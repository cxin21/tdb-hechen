
const ids=[["m_1794281541333_1c55b086","m_1794281541333_4042e9b7"],["m_1794281541333_b2bd3bb9","m_1794281541333_d1d21df6"],["m_1794281110409_33e0f383","m_1794281110409_8952dc6e"],["m_1794286400325_1d2dfbe3","m_1794287257062_deeee5ff"]];
for(const [a,b] of ids){ const ms=x=>Number(x.split("_")[1]); console.log(a.slice(0,30), b.slice(0,30), "sameBatch="+(ms(a)===ms(b))); }
