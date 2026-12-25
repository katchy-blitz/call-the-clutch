const R = (hero,planted,left,answer,units,charge,kills,why) => ({hero,planted,left,answer,units,charge,kills,why});
const PRACTICE_ROUNDS = [
  R("a",true,31,0,[["a",14,48,22,30,0],["d",55,14,34,20,1],["d",62,56,38,36,1]],[24,20],[[0,1,.4],[0,2,.8]],"They waited beside the bomb and took the two enemies one at a time."),
  R("d",true,8,1,[["d",90,60,82,46,0],["a",56,26,66,24,0]],[76,16],[],"They were too far away to reach the bomb and switch it off."),
  R("d",true,30,0,[["d",90,36,78,20,0],["a",46,48,66,28,1]],[78,18],[[0,1,.45]],"They beat the last enemy and still had time to switch off the bomb."),
  R("a",false,9,1,[["a",48,66,44,50,0],["d",12,10,30,32,0],["d",72,14,56,38,0]],null,[[1,0,.8]],"Time was nearly gone and they ran into two enemies."),
  R("a",false,40,0,[["a",50,64,82,20,0],["d",20,18,56,46,1]],null,[[0,1,.55]],"They fooled the enemy into coming the wrong way, then struck."),
  R("d",false,25,1,[["d",84,14,68,30,1],["a",48,52,62,36,1],["a",96,56,80,38,0]],null,[[0,1,.4],[2,0,.75]],"Two enemies came from two sides at once."),
  R("a",true,24,0,[["a",12,52,18,34,0],["d",60,10,32,22,1],["d",70,40,40,30,1],["d",44,62,30,44,1]],[24,22],[[0,1,.3],[0,2,.55],[0,3,.8]],"They held a hidden spot and picked off all three."),
  R("d",true,19,1,[["d",92,58,78,36,1],["a",70,8,72,12,0],["a",52,26,62,30,0],["a",88,30,86,28,0]],[76,18],[[2,0,.6]],"Three enemies were watching the bomb from three sides."),
  R("a",false,30,1,[["a",48,64,30,32,1],["d",14,14,20,24,0],["d",34,8,32,20,0]],null,[[1,0,.7]],"They walked into two enemies who were waiting together."),
  R("d",false,14,0,[["d",18,16,20,18,0],["a",60,52,40,36,1],["a",74,44,58,40,0]],null,[[0,1,.5]],"They stayed hidden until time ran out.")
];
if (typeof window !== "undefined") window.PRACTICE_ROUNDS = PRACTICE_ROUNDS;
if (typeof module !== "undefined") module.exports = PRACTICE_ROUNDS;