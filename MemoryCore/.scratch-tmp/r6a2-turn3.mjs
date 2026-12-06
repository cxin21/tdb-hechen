
const r = await fetch("http://127.0.0.1:8420/v3/soul/turn?team=team-2k12lgb650&user=usr-2m7b1144d9&agent=agt-2m7buribzz");
const j = await r.json();
console.log(JSON.stringify({status:r.status, data:j.data}, null, 1));
