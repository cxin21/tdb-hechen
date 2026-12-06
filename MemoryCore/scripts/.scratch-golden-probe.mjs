import { assembleSoulCard } from "../src/core/soul/card-service.ts";
const PERSON_A="p_a", PERSON_B="p_b";
const TENANT={teamId:"t-sim",userId:"u-sim",agentId:"a-sim"};
function item(p){return {itemId:`i-${p.layer}-${p.text.slice(0,8)}`,state:"active",weight:0.7,evidenceIds:["e1"],evidenceDays:["2026-11-08"],evidenceOrigins:["user"],createdAt:"2026-11-08T00:00:00.000Z",updatedAt:"2026-11-08T00:00:00.000Z",lastEvidenceAt:"2026-11-08T00:00:00.000Z",...p};}
const items=[
 item({layer:"human",text:"相处：他偏好先灰度再全量",lastEvidenceAt:"2026-11-08T10:00:00.000Z",meta:{person:{key:PERSON_A}}}),
 item({layer:"human",text:"相处：他讨厌被替着做决定",lastEvidenceAt:"2026-11-08T09:00:00.000Z",meta:{person:{key:PERSON_A}}}),
 item({layer:"human",text:"约定：他管发布窗口",lastEvidenceAt:"2026-11-08T08:00:00.000Z",meta:{person:{key:PERSON_B}}}),
 item({layer:"human",text:"要求：他要求结论带证据",lastEvidenceAt:"2026-11-08T07:00:00.000Z",meta:{person:{key:PERSON_B}}}),
 item({layer:"human",text:"身份：先把结论说清楚",lastEvidenceAt:"2026-11-08T06:00:00.000Z",meta:{person:{key:""}}}),
 item({layer:"relationship",text:"R1：他上次说别替他猜",lastEvidenceAt:"2026-11-08T05:00:00.000Z"}),
];
const store={readLastSoulSnapshot:async()=>null,listSoulPersona:async()=>items,readSoulTraitState:async()=>null,listSoulTraitLabels:async()=>[],writeSoulSnapshot:()=>{},listSoulPersons:async()=>[{personKey:PERSON_A,displayName:"何晨",aliases:["小何"]},{personKey:PERSON_B,displayName:"林工",aliases:[]}],listSoulEpisodes:async()=>[]};
const card=await assembleSoulCard({store,tenant:TENANT,readAgentProfile:async()=>({name:"小满"})});
console.log(JSON.stringify({chars:card.chars,text:card.text},null,0));
