(function () {
  const ROLES = {
    MAFIA: "mafia",
    SHERIFF: "sheriff",
    DOCTOR: "doctor",
    TOWN: "town",
  };

  const ROLE_LABEL = {
    [ROLES.MAFIA]: "Mafia",
    [ROLES.SHERIFF]: "Sheriff",
    [ROLES.DOCTOR]: "Doctor",
    [ROLES.TOWN]: "Town",
  };

  const SCREENS = [
    "ol-join",
    "ol-lobby",
    "ol-reveal",
    "ol-night-mafia",
    "ol-night-doctor",
    "ol-night-sheriff",
    "ol-day",
    "ol-end",
  ];

  const $ = (id) => document.getElementById(id);

  const socket = io();

  let myPlayerId = null;
  let myRole = null;
  let isRoomOwner = false;
  let roomCodeStr = "";
  let lastState = null;
  let lastVoteNightKey = -1;
  let localVoteLocked = false;
  let mafiaSubmitted = false;
  let sheriffLocalResult = false;

  function showScreens(activeId) {
    SCREENS.forEach((id) => {
      const el = $(id);
      if (el) el.classList.toggle("active", id === activeId);
    });
  }

  function alivePlayers(s) {
    return (s.players || []).filter((p) => p.alive);
  }

  function fillSelect(sel, players, emptyOpt) {
    sel.innerHTML = "";
    if (emptyOpt) {
      const o = document.createElement("option");
      o.value = "";
      o.textContent = emptyOpt;
      sel.appendChild(o);
    }
    players.forEach((p) => {
      const o = document.createElement("option");
      o.value = p.id;
      o.textContent = p.name;
      sel.appendChild(o);
    });
  }

  function render(state) {
    lastState = state;
    if (!state || !myPlayerId) return;

    const meP = state.players.find((p) => p.id === myPlayerId);
    if (state.phase !== "night_mafia") mafiaSubmitted = false;
    if (state.phase !== "night_sheriff") {
      sheriffLocalResult = false;
      $("ol-sher-result-wrap").classList.add("hidden");
      $("ol-sher-action").classList.remove("hidden");
    }

    if (state.phase === "day_vote") {
      if (lastVoteNightKey !== state.nightIndex) {
        lastVoteNightKey = state.nightIndex;
        localVoteLocked = false;
      }
    }

    switch (state.phase) {
      case "lobby":
        showScreens("ol-lobby");
        $("ol-room-display").textContent = roomCodeStr;
        const ul = $("ol-player-names");
        ul.innerHTML = "";
        state.players.forEach((p) => {
          const li = document.createElement("li");
          li.textContent = p.name;
          ul.appendChild(li);
        });
        const hc = $("ol-owner-controls");
        const st = $("ol-btn-start");
        const hint = $("ol-lobby-hint");
        if (isRoomOwner) {
          hc.classList.remove("hidden");
          st.classList.remove("hidden");
          hint.classList.add("hidden");
          $("ol-mafia-lobby").value = String(state.mafiaCount ?? 1);
        } else {
          hc.classList.add("hidden");
          st.classList.add("hidden");
          hint.classList.remove("hidden");
        }
        return;

      case "reveal":
        showScreens("ol-reveal");
        $("ol-role-text").textContent = ROLE_LABEL[myRole] || "?";
        if (typeof rolePortraitUrl === "function") {
          $("ol-role-portrait-img").src = rolePortraitUrl(myRole);
          $("ol-role-portrait-img").alt = ROLE_LABEL[myRole] || "";
          $("ol-role-portrait-wrap").classList.remove("hidden");
        }
        const hn = $("ol-btn-start-night");
        const rw = $("ol-reveal-wait");
        if (isRoomOwner) {
          hn.classList.remove("hidden");
          rw.classList.add("hidden");
        } else {
          hn.classList.add("hidden");
          rw.classList.remove("hidden");
        }
        return;

      case "night_mafia": {
        showScreens("ol-night-mafia");
        $("ol-n-n").textContent = String(state.nightIndex + 1);
        const artM = $("ol-art-mafia");
        const imMafia = myRole === ROLES.MAFIA && meP && meP.alive;
        if (typeof rolePortraitUrl === "function") {
          artM.innerHTML =
            '<img src="' +
            rolePortraitUrl(ROLES.MAFIA) +
            '" alt="" class="role-img role-img--sm"/>';
        } else {
          artM.innerHTML = "";
        }
        const act = $("ol-mafia-action");
        const wo = $("ol-mafia-waitonly");
        const targets = alivePlayers(state);
        fillSelect($("ol-pick-kill"), targets, "Choose…");
        $("ol-mafia-prog").textContent = state.mafiaProgress
          ? `Mafia votes in: ${state.mafiaProgress.cast} / ${state.mafiaProgress.total}`
          : "";
        if (imMafia) {
          wo.classList.add("hidden");
          if (mafiaSubmitted) {
            act.classList.add("hidden");
            wo.classList.remove("hidden");
          } else {
            act.classList.remove("hidden");
            $("ol-mafia-wait").classList.add("hidden");
          }
        } else {
          act.classList.add("hidden");
          wo.classList.remove("hidden");
        }
        return;
      }

      case "night_doctor": {
        showScreens("ol-night-doctor");
        $("ol-d-n").textContent = String(state.nightIndex + 1);
        const artD = $("ol-art-doctor");
        const imDoc = myRole === ROLES.DOCTOR && meP && meP.alive;
        if (typeof rolePortraitUrl === "function") {
          artD.innerHTML =
            '<img src="' +
            rolePortraitUrl(ROLES.DOCTOR) +
            '" alt="" class="role-img role-img--sm"/>';
        } else {
          artD.innerHTML = "";
        }
        $("ol-doc-action").classList.toggle("hidden", !imDoc);
        $("ol-doc-wait").classList.toggle("hidden", imDoc);
        fillSelect($("ol-pick-save"), alivePlayers(state), "Choose…");
        return;
      }

      case "night_sheriff": {
        showScreens("ol-night-sheriff");
        $("ol-s-n").textContent = String(state.nightIndex + 1);
        const artS = $("ol-art-sheriff");
        const imSher = myRole === ROLES.SHERIFF && meP && meP.alive;
        if (typeof rolePortraitUrl === "function") {
          artS.innerHTML =
            '<img src="' +
            rolePortraitUrl(ROLES.SHERIFF) +
            '" alt="" class="role-img role-img--sm"/>';
        } else {
          artS.innerHTML = "";
        }
        if (imSher) {
          $("ol-sher-wait").classList.add("hidden");
          if (sheriffLocalResult) {
            $("ol-sher-action").classList.add("hidden");
            $("ol-sher-result-wrap").classList.remove("hidden");
          } else {
            $("ol-sher-action").classList.remove("hidden");
            $("ol-sher-result-wrap").classList.add("hidden");
            fillSelect($("ol-pick-inv"), alivePlayers(state), "Choose…");
          }
        } else {
          $("ol-sher-action").classList.add("hidden");
          $("ol-sher-result-wrap").classList.add("hidden");
          $("ol-sher-wait").classList.remove("hidden");
        }
        return;
      }

      case "day_vote":
        showScreens("ol-day");
        $("ol-day-n").textContent = String(state.nightIndex + 1);
        $("ol-day-summary").textContent = state.daySummary || "";
        const vs = state.voteStatus;
        $("ol-vote-status").textContent = vs
          ? `Votes in: ${vs.cast} / ${vs.needed}`
          : "";
        const canVote = meP && meP.alive && !localVoteLocked;
        $("ol-vote-ui").classList.toggle("hidden", !canVote);
        $("ol-voted-done").classList.toggle("hidden", canVote);
        if (canVote) {
          fillSelect($("ol-pick-vote"), alivePlayers(state), "Abstain");
        }
        $("ol-btn-close-voting").classList.toggle("hidden", !isRoomOwner);
        return;

      case "ended":
        showScreens("ol-end");
        $("ol-win-title").textContent =
          state.winner === "mafia" ? "The Mafia wins" : "The town wins";
        $("ol-win-desc").textContent =
          state.winner === "mafia"
            ? "The last wolves outnumber or match honest folk."
            : "Every Mafia member has been eliminated.";
        const roster = $("ol-roster");
        roster.innerHTML = "<p><strong>Everyone’s roles</strong></p>";
        (state.rolesReveal || []).forEach((p) => {
          const line = document.createElement("p");
          line.textContent = `${p.name}: ${ROLE_LABEL[p.role]}${p.alive ? "" : " (out)"}`;
          roster.appendChild(line);
        });
        return;

      default:
        break;
    }
  }

  socket.on("connect", () => {
    $("ol-error").textContent = "";
  });

  socket.on("errorMsg", (msg) => {
    $("ol-error").textContent = msg;
  });

  socket.on("joined", ({ roomCode, playerId, isRoomOwner: owner }) => {
    myPlayerId = playerId;
    isRoomOwner = owner;
    roomCodeStr = roomCode;
    showScreens("ol-lobby");
  });

  socket.on("yourRole", ({ role }) => {
    myRole = role;
  });

  socket.on("roomState", (s) => {
    render(s);
  });

  socket.on("sheriffResult", ({ yes }) => {
    sheriffLocalResult = true;
    const ban = $("ol-sher-banner");
    const tx = $("ol-sher-result-text");
    ban.classList.remove("yes", "no");
    if (yes) {
      ban.classList.add("yes");
      tx.textContent = "Yes — Mafia";
    } else {
      ban.classList.add("no");
      tx.textContent = "No — not Mafia";
    }
    $("ol-sher-action").classList.add("hidden");
    $("ol-sher-result-wrap").classList.remove("hidden");
  });

  $("ol-btn-create").addEventListener("click", () => {
    const name = $("ol-name-create").value.trim();
    const mafiaCount = Math.max(1, Math.min(6, parseInt($("ol-mafia-create").value, 10) || 1));
    if (!name) {
      $("ol-error").textContent = "Enter your name.";
      return;
    }
    socket.emit("createRoom", { name, mafiaCount });
  });

  $("ol-btn-join").addEventListener("click", () => {
    const name = $("ol-name-join").value.trim();
    const code = $("ol-code").value.trim().toUpperCase();
    if (!name || !code) {
      $("ol-error").textContent = "Enter name and room code.";
      return;
    }
    socket.emit("joinRoom", { code, name });
  });

  $("ol-mafia-lobby").addEventListener("change", () => {
    const n = Math.max(1, Math.min(6, parseInt($("ol-mafia-lobby").value, 10) || 1));
    socket.emit("setMafiaCount", { count: n });
  });

  $("ol-btn-start").addEventListener("click", () => {
    socket.emit("startGame");
  });

  $("ol-btn-start-night").addEventListener("click", () => {
    socket.emit("startNight");
  });

  $("ol-btn-kill").addEventListener("click", () => {
    const v = $("ol-pick-kill").value;
    if (!v) return;
    mafiaSubmitted = true;
    $("ol-mafia-action").classList.add("hidden");
    $("ol-mafia-waitonly").classList.remove("hidden");
    socket.emit("mafiaKill", { targetId: v });
  });

  $("ol-btn-save").addEventListener("click", () => {
    const v = $("ol-pick-save").value;
    if (!v) return;
    socket.emit("doctorSave", { targetId: v });
  });

  $("ol-btn-inv").addEventListener("click", () => {
    const v = $("ol-pick-inv").value;
    if (!v) return;
    socket.emit("sheriffInvestigate", { targetId: v });
  });

  $("ol-btn-dawn").addEventListener("click", () => {
    socket.emit("sheriffContinue");
  });

  $("ol-btn-vote").addEventListener("click", () => {
    const raw = $("ol-pick-vote").value;
    const targetId = raw === "" ? null : raw;
    socket.emit("dayVote", { targetId });
    localVoteLocked = true;
    render(lastState);
  });

  $("ol-btn-close-voting").addEventListener("click", () => {
    socket.emit("closeVoting");
  });
})();
