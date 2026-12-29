// Original paper stickers. Coordinates share a 72 × 72 viewBox.
const stickers = (() => {
  const ink='#423334', cream='#fff8e6', gold='#ffbb52', pink='#ff9792', brown='#b77447';
  const path=(d,fill='none',weight=2.6)=>`<path d="${d}" fill="${fill}" stroke-width="${weight}"/>`;
  const oval=(x,y,rx,ry,fill,w=2.6)=>`<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}" stroke-width="${w}"/>`;
  const dot=(x,y,r,fill=ink)=>oval(x,y,r,r,fill,0);
  const pair=s=>s+'<g transform="translate(72 0) scale(-1 1)">'+s+'</g>';
  const eyes=(x=24,y=39)=>pair(oval(x,y,2.55,3.55,ink,0)+dot(x-.6,y-1,.8,'white')+oval(x-5,y+7,4,2.4,pink,0));
  const smile=path('M31 47q5 6 10 0');
  const snout=path('M32 43Q36 41 40 43L36 46Z',ink,1)+path('M29 48q4 4 7-2 3 6 7 2','none',2);
  const head=c=>oval(36,39,27,23,c);
  const ears=c=>pair(oval(16,21,10,10,c));
  const cat=c=>path('M9 38L11 14Q12 8 26 20Q36 17 46 20Q60 8 61 14L63 38C68 71 4 71 9 38Z',c);
  const stripe=path('M29 21l1 6m6-7v10m7-9-1 6');
  const whiskers=pair(path('M16 44L5 42m11 7L6 52','none',2));
  const bird=path('M29 43L36 40 43 43 36 49Z',gold,2);
  const body=c=>path('M12 48Q12 10 36 10T60 48Q60 63 36 63T12 48Z',c);
  const wing=c=>path('M32 30C1-12-6 44 19 40Q2 60 24 62L34 46Z',c);
  const seal=(shape)=>`<svg viewBox="0 0 72 72" aria-hidden="true" fill="none" stroke="${ink}" stroke-linejoin="round" stroke-linecap="round">${shape}</svg>`;
  const animals=[
    cat('#ffcd74')+stripe+eyes()+snout+whiskers,
    head('#ffdea4')+pair(path('M24 20Q16 10 8 24T7 44Q16 48 24 20Z',brown))+oval(36,48,11,9,cream,0)+eyes(26)+snout,
    pair(oval(23,23,8,20,cream)+oval(23,20,3.8,11,pink,0))+oval(36,44,26,19,cream)+eyes(25,42)+snout,
    cat('#fa894b')+path('M11 36Q25 35 36 47 47 35 61 36C68 67 4 67 11 36Z',cream,0)+eyes(23,36)+snout,
    ears(ink)+head(cream)+pair(oval(24,39,9,10,ink,0)+dot(25,37,2.2,'white'))+snout,
    oval(36,36,31,30,'#d77739')+ears(gold)+oval(36,39,22,21,gold)+eyes(26)+snout,
    ears('#ff9c45')+head('#ff9c45')+stripe+pair(path('M11 34l7 3m-7 9 6-2'))+oval(36,48,12,9,cream,0)+eyes(25)+snout,
    pair(oval(12,40,10,11,brown))+oval(36,36,25,26,brown)+path('M36 29C18 11 1 57 36 58C71 57 54 11 36 29Z','#ffdbac',0)+eyes(26)+smile,
    pair(oval(16,34,13,19,'#9fafe4')+oval(15,34,8,13,'#e0b6cc',0))+oval(36,33,21,21,'#b7c8fa')+eyes(25,33)+path('M30 42v12Q30 68 45 62L43 55Q39 57 41 42','#b7c8fa')+path('M31 49h5m-5 6h4','none',1.6),
    pair(path('M26 22L23 9')+oval(23,9,4,4,brown)+path('M22 25Q1 9 8 27Q12 33 22 30Z',gold))+oval(36,39,20,25,'#ffd46a')+dot(32,23,5,brown)+dot(44,28,4,brown)+eyes(26,37)+oval(36,53,20,11,'#ffe3b2')+pair(dot(30,52,2)),
    pair(path('M25 24Q9 1 9 17Q9 30 25 30Z',cream))+oval(36,37,21,26,cream)+stripe+pair(path('M17 34l5 2m-4 6 4 1'))+eyes(27,38)+oval(36,54,18,10,'#716477')+pair(dot(30,52,2)),
    path('M7 46L3 32 11 30 9 18 21 20 26 8 35 15 45 7 50 19 62 17 60 28 69 32 64 42 68 51Q32 76 7 46Z',brown)+oval(36,44,24,16,'#ffebc6')+eyes(25,42)+dot(36,48,4),
    pair(oval(24,62,8,4,gold))+body('#494763')+path('M36 30C17 8 3 61 36 60C69 61 55 8 36 30Z',cream,0)+eyes(26,37)+bird,
    path('M10 36L9 12 24 20Q36 16 48 20L63 12 62 36Q62 64 36 64T10 36Z','#c98e68')+pair(oval(23,35,13,14,cream)+dot(24,35,6)+dot(22,33,2,'white'))+bird,
    path('M33 22Q21 10 36 16Q45 1 43 18',gold)+head('#ffde60')+eyes(24,37)+bird,
    oval(36,36,26,25,'#65caa3')+eyes(24,34)+path('M15 46Q36 36 57 46Q54 60 36 59T15 46Z',gold)+path('M23 49Q36 52 49 49','none',1.8),
    oval(36,43,29,18,'#93d875')+pair(oval(20,29,11,12,'#93d875')+dot(20,29,6,'white')+dot(20,29,3))+path('M23 46q13 11 26 0')+pair(oval(16,45,4,3,pink,0)),
    pair(oval(20,55,8,7,'#95d26f'))+oval(36,34,26,23,'#56ae82')+path('M18 22L36 31 54 22M36 31V16')+oval(36,45,18,16,'#b8e47c')+eyes(28,44)+path('M32 51q4 5 8 0'),
    oval(35,55,28,9,'#91d571')+path('M26 52Q35 39 28 33L47 29Q53 47 41 56','#91d571')+oval(34,29,22,16,'#b2e175')+oval(34,29,22,16,'#b2e175',0)+pair(dot(24,28,3))+path('M34 39v8m-4 3 4-3 4 3','#ff9685',2),
    pair(wing('#c1a6ff')+dot(18,27,6,'#fff5af')+dot(22,50,4,pink)+path('M35 28Q33 14 26 16'))+oval(36,39,7,17,'#ffe19c')+dot(34,32,1.6)+dot(39,32,1.6),
    pair(oval(22,20,11,13,'#ccf3ff'))+oval(36,41,26,20,'#ffdc5c')+path('M43 24Q53 41 43 58M53 28Q61 42 54 54',ink,5)+dot(19,40,3)+dot(33,40,3)+path('M23 46q4 4 7 0'),
    path('M13 42C-3 0 75 0 59 42Q76 55 59 58L52 51Q51 69 40 60L36 52Q31 72 21 57L20 51Q4 68 5 49Z','#ff9489')+eyes(24,34)+oval(36,44,5,4,'#ffcdc4'),
    path('M6 40Q6 17 31 22L43 10 43 24Q56 28 58 43L68 36 64 53 52 49Q14 69 6 40Z','#82c8fa')+path('M10 45Q22 56 48 47Q31 60 14 52Z',cream,0)+dot(21,36,3)+path('M12 43q6 5 12 0'),
    path('M6 40Q8 20 27 22L40 8 44 22Q52 24 58 35L68 26 66 51 56 44Q19 68 6 40Z','#91a8cf')+path('M13 42L21 49 26 42 32 47 38 39Z',cream,1.6)+dot(21,34,3)+path('M43 32l2 6m3-7 2 5','none',2)
  ].map(seal);
  const bread=seal(path('M13 34C-3 15 25 7 36 12C55 5 75 21 59 34V57Q59 64 52 64H20Q13 64 13 57Z','#ffbc72')+path('M19 34Q9 17 35 18Q63 17 53 34V57H19Z',cream,0)+eyes(26,37)+smile);
  const mystery=seal(cat('#fff3d7')+whiskers+path('M29 34C29 23 48 24 43 35L36 42V44','none',4)+dot(36,51,2.6));
  const prize=seal(pair(path('M18 20H6Q7 42 26 41',gold))+path('M13 12H59Q58 43 40 48V56L52 59V64H20V59L32 56V48Q14 43 13 12Z','#ffcc4c')+path('M36 17L40 25 49 26 42 33 44 41 36 37 28 41 30 33 23 26 32 25Z',cream,2));
  return {animals,bread,mystery,prize};
})();
