/** Shared portrait paths — files in assets/roles/{mafia,sheriff,doctor,town}.png */
(function () {
  const EXT = ".png";

  function portraitUrl(role) {
    var r = String(role || "town").toLowerCase();
    if (r !== "mafia" && r !== "sheriff" && r !== "doctor" && r !== "town") r = "town";
    return "assets/roles/" + r + EXT;
  }

  window.rolePortraitUrl = portraitUrl;
})();
