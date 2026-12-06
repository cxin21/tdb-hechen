const u="http://127.0.0.1:8420/v3/soul/injection/stats?team=team-2k12lgb650&user=usr-2m7b1144d9&agent=agt-2m7buribzz";
const r=await fetch(u); console.log("status",r.status); console.log(JSON.stringify(await r.json()).slice(0,1500));
