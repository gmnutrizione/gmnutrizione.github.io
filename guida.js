(function(){
  var ENDPOINT = "https://ipereqxfukghczjynpnu.supabase.co/functions/v1/guida-lead";
  var f = document.getElementById('gl-form');
  if(!f) return;
  var err = document.getElementById('gl-err'), btn = document.getElementById('gl-btn');
  function showErr(m){ err.textContent = m; err.style.display = 'block'; }
  f.addEventListener('submit', async function(e){
    e.preventDefault();
    var n = document.getElementById('gl-nome').value.trim();
    var t = document.getElementById('gl-tel').value.replace(/[\s.\-()]/g, '');
    var m = document.getElementById('gl-mail').value.trim();
    if(n.length < 2) return showErr('Scrivi il tuo nome.');
    if(!/^(\+|00)?[0-9]{8,14}$/.test(t)) return showErr('Controlla il numero di telefono.');
    if(!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(m)) return showErr("Controlla l'indirizzo email.");
    if(!document.getElementById('gl-priv').checked) return showErr("Per scaricare la guida serve accettare l'informativa privacy.");
    err.style.display = 'none'; btn.disabled = true; btn.textContent = 'Un attimo…';
    var url = '#';
    try{
      var r = await fetch(ENDPOINT, {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({nome: n, telefono: t, email: m, privacy: true, sito: document.getElementById('gl-sito').value})
      });
      var d = await r.json();
      if(r.status === 429) throw new Error("Troppe richieste, riprova tra un po'.");
      if(!r.ok || !d.ok) throw new Error('Qualcosa non ha funzionato. Riprova o scrivimi su WhatsApp.');
      url = d.url || '#';
    }catch(x){
      btn.disabled = false; btn.textContent = 'Scarica la guida gratis';
      return showErr(x.message || 'Errore di connessione, riprova.');
    }
    document.getElementById('gl-dl').href = url;
    document.getElementById('gl-okh').textContent = 'Grazie, ' + n.split(' ')[0] + '!';
    f.style.display = 'none';
    document.getElementById('gl-ok').style.display = 'block';
  });
})();

(function(){
  var go = document.querySelector('.gl-go');
  if(!go) return;
  go.addEventListener('click', function(e){
    var f = document.getElementById('gl-form'), nx = document.getElementById('dentro');
    if(!f) return;
    e.preventDefault();
    var hd = document.querySelector('header'), hh = hd ? hd.offsetHeight : 0;
    var ft = f.getBoundingClientRect().top + window.pageYOffset;
    var y = ft - hh - 10;
    if(nx){
      var nt = nx.getBoundingClientRect().top + window.pageYOffset;
      y = Math.min(y, nt + 150 - window.innerHeight);
      y = Math.max(y, 0);
      var ymax = ft - hh - 10; if(y > ymax) y = ymax;
    }
    window.scrollTo({top: Math.max(y, 0), behavior: 'smooth'});
  });
})();
