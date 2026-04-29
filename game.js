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

  /** @type {{ id: string, name: string, role: string, alive: boolean }[]} */
  let players = [];
  let nightIndex = 0;
  let mafiaKillId = "";
  let doctorSaveId = "";
  let sheriffCheckId = "";
  /** Night victim whose role is revealed the *next* morning (not same morning). */
  let victimRoleToRevealNextDay = null;

  const LOCAL_QUIPS = [
    "The streetlights judge everyone equally poorly.",
    "Even the rats filed paperwork.",
    "Coffee’s cold. Justice is lukewarm.",
    "Someone ordered chaos—delivery arrived early.",
    "The neighborhood watch was watching the wrong neighborhood.",
    "City hall sends thoughts and prayers via fax.",
    "Noir enough for you, or should we add more fog?",
    "The news said ‘unrelated incident.’ They always do.",
  ];

  function randomLocalQuip() {
    return LOCAL_QUIPS[Math.floor(Math.random() * LOCAL_QUIPS.length)];
  }

  const $ = (id) => document.getElementById(id);

  function showScreen(id) {
    document.querySelectorAll(".screen").forEach((el) => {
      el.classList.toggle("active", el.id === id);
    });
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function alive() {
    return players.filter((p) => p.alive);
  }

  function playerById(id) {
    return players.find((p) => p.id === id);
  }

  function assignRoles(names, mafiaCount) {
    const ids = names.map((name, i) => ({
      id: "p" + i + "-" + Math.random().toString(36).slice(2, 8),
      name: name.trim(),
      role: ROLES.TOWN,
      alive: true,
    }));
    const shuffled = shuffle(ids);
    let idx = 0;
    for (let m = 0; m < mafiaCount; m++) {
      shuffled[idx++].role = ROLES.MAFIA;
    }
    shuffled[idx++].role = ROLES.SHERIFF;
    shuffled[idx++].role = ROLES.DOCTOR;
    return shuffle(shuffled);
  }

  function minPlayersForMafia(m) {
    return m + 2;
  }

  function aliveWithRole(role) {
    return alive().filter((p) => p.role === role);
  }

  function fillSelect(selectEl, list, emptyLabel) {
    selectEl.innerHTML = "";
    if (emptyLabel) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = emptyLabel;
      selectEl.appendChild(opt);
    }
    list.forEach((p) => {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.name;
      selectEl.appendChild(opt);
    });
  }

  function updateNightNumbers() {
    const n = String(nightIndex + 1);
    ["night-num-intro", "night-num-mafia", "night-num-doctor", "night-num-sheriff"].forEach((id) => {
      const el = $(id);
      if (el) el.textContent = n;
    });
  }

  function checkWin() {
    const a = alive();
    const mafiaLeft = a.filter((p) => p.role === ROLES.MAFIA).length;
    const townLeft = a.filter((p) => p.role !== ROLES.MAFIA).length;
    if (mafiaLeft === 0) {
      return { winner: "town", mafiaLeft, townLeft };
    }
    if (mafiaLeft >= townLeft) {
      return { winner: "mafia", mafiaLeft, townLeft };
    }
    return null;
  }

  function renderWin(w) {
    $("win-title").textContent =
      w.winner === "mafia" ? "The Mafia wins" : "The town wins";
    $("win-body").textContent =
      w.winner === "mafia"
        ? "The last wolves stand equal or greater than honest folk. The city belongs to them."
        : "Every member of the Mafia has been eliminated. Order returns — for now.";
    const roster = $("role-roster");
    roster.innerHTML = "<p><strong>Roles</strong></p>";
    players.forEach((p) => {
      const line = document.createElement("p");
      line.textContent = `${p.name}: ${ROLE_LABEL[p.role]}${p.alive ? "" : " (eliminated)"}`;
      roster.appendChild(line);
    });
    showScreen("screen-win");
  }

  function startNightIntro() {
    updateNightNumbers();
    $("night-intro-text").textContent =
      "Streetlamps flicker. Pass the device when prompted — only that player should see the screen.";
    showScreen("screen-night-intro");
  }

  function openMafiaNight() {
    const targets = alive();
    fillSelect($("pick-mafia-kill"), targets, "Choose…");
    $("pick-mafia-kill").value = "";
    showScreen("screen-night-mafia");
  }

  function openDoctorNight() {
    const targets = alive();
    fillSelect($("pick-doctor-save"), targets, "Choose…");
    $("pick-doctor-save").value = "";
    showScreen("screen-night-doctor");
  }

  function openSheriffNight() {
    const targets = alive();
    fillSelect($("pick-sheriff-check"), targets, "Choose…");
    $("pick-sheriff-check").value = "";
    $("sheriff-result").classList.add("hidden");
    $("sheriff-result").classList.remove("yes", "no");
    $("btn-sheriff-done").classList.add("hidden");
    $("btn-sheriff-confirm").classList.remove("hidden");
    showScreen("screen-night-sheriff");
  }

  function resolveNightAndShowDay() {
    const parts = [];

    if (victimRoleToRevealNextDay) {
      const v = victimRoleToRevealNextDay;
      parts.push(
        `The town finally learns: <strong>${escapeHtml(v.name)}</strong> was <strong>${ROLE_LABEL[v.role]}</strong>.`
      );
      victimRoleToRevealNextDay = null;
    }

    const kill = mafiaKillId ? playerById(mafiaKillId) : null;
    const save = doctorSaveId ? playerById(doctorSaveId) : null;
    let killed = null;
    if (kill && save && kill.id === save.id) {
      killed = null;
    } else if (kill) {
      kill.alive = false;
      killed = kill;
    }

    const dayNum = nightIndex + 1;
    $("day-num").textContent = String(dayNum);

    if (killed) {
      parts.push(
        `<strong>${escapeHtml(killed.name)}</strong> was found overnight—their role stays secret until next sunrise.`
      );
      victimRoleToRevealNextDay = { name: killed.name, role: killed.role };
    } else if (parts.length === 0) {
      parts.push("No one died last night.");
    } else {
      parts.push("Otherwise last night: no new bodies.");
    }

    let html = parts.join("<br><br>");
    html += `<br><br>— ${escapeHtml(randomLocalQuip())}`;
    $("day-summary").innerHTML = html;

    const votePool = alive();
    fillSelect($("pick-lynch"), votePool, "Select player…");
    $("pick-lynch").value = "";

    const w = checkWin();
    if (w) {
      renderWin(w);
      return;
    }

    showScreen("screen-day");
  }

  function escapeHtml(s) {
    const d = document.createElement("div");
    d.textContent = s;
    return d.innerHTML;
  }

  function finishDayLynch(lynchedId) {
    if (lynchedId) {
      const p = playerById(lynchedId);
      if (p) p.alive = false;
    }
    const w = checkWin();
    if (w) {
      renderWin(w);
      return;
    }
    nightIndex += 1;
    mafiaKillId = "";
    doctorSaveId = "";
    sheriffCheckId = "";
    startNightIntro();
  }

  /* Setup */
  let pendingNames = [];

  function renderPlayerChips() {
    const ul = $("player-list");
    ul.innerHTML = "";
    pendingNames.forEach((name, i) => {
      const li = document.createElement("li");
      li.textContent = name;
      const rm = document.createElement("button");
      rm.type = "button";
      rm.setAttribute("aria-label", "Remove " + name);
      rm.textContent = "×";
      rm.addEventListener("click", () => {
        pendingNames.splice(i, 1);
        renderPlayerChips();
      });
      li.appendChild(rm);
      ul.appendChild(li);
    });
  }

  function addPlayer() {
    const input = $("player-input");
    const name = input.value.trim();
    if (!name) return;
    if (pendingNames.some((n) => n.toLowerCase() === name.toLowerCase())) {
      $("setup-error").textContent = "That name is already listed.";
      return;
    }
    pendingNames.push(name);
    input.value = "";
    $("setup-error").textContent = "";
    renderPlayerChips();
  }

  $("btn-add-player").addEventListener("click", addPlayer);
  $("player-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addPlayer();
    }
  });

  $("btn-start").addEventListener("click", () => {
    $("setup-error").textContent = "";
    const mafiaCount = Math.max(1, parseInt($("mafia-count").value, 10) || 1);
    const minP = minPlayersForMafia(mafiaCount);
    if (pendingNames.length < minP) {
      $("setup-error").textContent = `Need at least ${minP} players (${mafiaCount} mafia + sheriff + doctor).`;
      return;
    }
    if (mafiaCount > pendingNames.length - 2) {
      $("setup-error").textContent = "Too many mafia for this player count.";
      return;
    }
    players = assignRoles(pendingNames, mafiaCount);
    nightIndex = 0;
    mafiaKillId = "";
    doctorSaveId = "";
    sheriffCheckId = "";
    victimRoleToRevealNextDay = null;

    const grid = $("reveal-buttons");
    grid.innerHTML = "";
    $("reveal-card").classList.add("hidden");
    pendingNames.forEach((name) => {
      const p = players.find((x) => x.name === name);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = name;
      btn.addEventListener("click", () => {
        $("reveal-role").textContent = ROLE_LABEL[p.role];
        if (typeof rolePortraitUrl === "function") {
          $("reveal-portrait-img").src = rolePortraitUrl(p.role);
          $("reveal-portrait-img").alt = ROLE_LABEL[p.role];
          $("reveal-portrait-wrap").classList.remove("hidden");
        }
        $("reveal-card").classList.remove("hidden");
      });
      grid.appendChild(btn);
    });

    showScreen("screen-reveal");
  });

  $("btn-hide-role").addEventListener("click", () => {
    $("reveal-portrait-wrap").classList.add("hidden");
    $("reveal-card").classList.add("hidden");
  });

  $("btn-reveal-done").addEventListener("click", () => {
    startNightIntro();
  });

  $("btn-night-mafia").addEventListener("click", () => {
    openMafiaNight();
  });

  $("btn-mafia-confirm").addEventListener("click", () => {
    const v = $("pick-mafia-kill").value;
    if (!v) return;
    mafiaKillId = v;
    if (aliveWithRole(ROLES.DOCTOR).length) {
      doctorSaveId = "";
      openDoctorNight();
    } else if (aliveWithRole(ROLES.SHERIFF).length) {
      doctorSaveId = "";
      openSheriffNight();
    } else {
      doctorSaveId = "";
      resolveNightAndShowDay();
    }
  });

  $("btn-doctor-confirm").addEventListener("click", () => {
    const v = $("pick-doctor-save").value;
    if (!v) return;
    doctorSaveId = v;
    if (aliveWithRole(ROLES.SHERIFF).length) {
      openSheriffNight();
    } else {
      resolveNightAndShowDay();
    }
  });

  $("btn-sheriff-confirm").addEventListener("click", () => {
    const v = $("pick-sheriff-check").value;
    if (!v) return;
    sheriffCheckId = v;
    const target = playerById(v);
    const isMafia = target && target.role === ROLES.MAFIA;
    const banner = $("sheriff-result");
    const text = $("sheriff-result-text");
    banner.classList.remove("hidden", "yes", "no");
    if (isMafia) {
      banner.classList.add("yes");
      text.textContent = "Yes — Mafia";
    } else {
      banner.classList.add("no");
      text.textContent = "No — not Mafia";
    }
    $("btn-sheriff-confirm").classList.add("hidden");
    $("btn-sheriff-done").classList.remove("hidden");
  });

  $("btn-sheriff-done").addEventListener("click", () => {
    resolveNightAndShowDay();
  });

  $("btn-lynch-confirm").addEventListener("click", () => {
    const v = $("pick-lynch").value;
    if (!v) return;
    finishDayLynch(v);
  });

  $("btn-skip-lynch").addEventListener("click", () => {
    finishDayLynch("");
  });

  $("btn-new-game").addEventListener("click", () => {
    pendingNames = players.map((p) => p.name);
    players = [];
    victimRoleToRevealNextDay = null;
    renderPlayerChips();
    $("mafia-count").value = "1";
    showScreen("screen-setup");
  });
})();
