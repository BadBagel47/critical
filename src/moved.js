// The game has moved (D-269, R-1248, F-289): the old address on GitHub Pages sends everyone on to the game's own
// address, critical.trythis.one, where the rooms for online play are too. The rest of the address goes along, so a
// link to a room or to the play-test list still leads to it. Saves stay behind with the old address: a browser keeps
// them for each address apart.
// The game's first address on Cloudflare stays open, so that the games saved there can be exported to a file and
// imported at the new address. Its title says where the game is now (F-289).
(function (window, where) {
  if (where.hostname === 'critical.l8p1.workers.dev') window['criticalMovedTo'] = 'CRITICAL.TRYTHIS.ONE';
  if (where.hostname !== 'badbagel47.github.io') return;
  var rest = where.pathname.replace(/^\/critical\/?/, '');
  where.replace('https://critical.trythis.one/' + rest + where.search + where.hash);
})(window, window.location);
