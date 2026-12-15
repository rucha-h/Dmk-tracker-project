// Shared navigation. Add or remove a tab here and every page updates.
(function () {
  var TABS = [
    ['dashboard', 'index.html', '🗺️', 'Dashboard'],
    ['characters', 'characters.html', '🌟', 'Characters'],
    ['attractions', 'attractions.html', '🏗️', 'Attractions'],
    ['costumes', 'costumes.html', '👗', 'Costumes'],
    ['tokens', 'tokens.html', '🪙', 'Tokens'],
    ['floats', 'floats.html', '🎡', 'Floats'],
    ['concessions', 'concessions.html', '🍦', 'Concessions'],
    ['campaign', 'campaign.html', '📖', 'Campaign'],
    ['decorations', 'decorations.html', '🎀', 'Decorations'],
    ['tips', 'tips.html', '💡', 'F2P Tips']
  ];
  var nav = document.getElementById('main-nav');
  if (!nav) return;
  var page = document.body.dataset.page;
  nav.innerHTML = TABS.map(function (t) {
    return '<a class="tab' + (t[0] === page ? ' active' : '') + '" href="' + t[1] + '">' +
      '<span class="tab-icon">' + t[2] + '</span>' + t[3] + '</a>';
  }).join('');
  var active = nav.querySelector('.tab.active');
  if (active) active.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' });
})();
