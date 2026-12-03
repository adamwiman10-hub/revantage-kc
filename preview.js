// This preview is a snapshot: nothing is submitted or saved.
(function(){
  var timer;
  function say(text){var el=document.getElementById('pv-msg'); if(!el) return; el.textContent=text; clearTimeout(timer); timer=setTimeout(function(){el.textContent=''},5000);}
  window.addEventListener('submit',function(e){e.preventDefault(); e.stopImmediatePropagation(); say('Nothing was sent. Forms work in the running application, not in this preview.');},true);
  window.addEventListener('click',function(e){var t=e.target.closest&&e.target.closest('[data-unavailable],[data-print]'); if(!t) return; e.preventDefault(); e.stopImmediatePropagation(); say('That is not part of this preview.');},true);
})();
