// Deterministic allocation engine, adapted from the locally tested checkpoint.
export function allocate(history,input,{rate,budget,weekday,horizon='p75'}={}){
 const valid=x=>typeof x==='number'&&Number.isFinite(x);
 if(!valid(rate)||rate<=0||!valid(budget)||budget<0||budget>1e8||!Number.isInteger(weekday)||weekday<0||weekday>6||!['p75','p90'].includes(horizon))throw Error('Invalid rate, budget, weekday or threshold');
 if(!Array.isArray(input)||input.length!==8||new Set(input.map(r=>r.category)).size!==8)throw Error('Exactly eight unique categories required');
 const cents=Math.floor(budget*100+1e-7);
 const rows=input.map(r=>{
 const h=history.categories[r.category];if(!h)throw Error('Unknown category: '+r.category);
 for(const k of ['stock','order_qty','order_cost'])if(!valid(r[k])||r[k]<0)throw Error('Invalid '+k);
 if(r.order_qty<=0||r.order_cost<=0||!['EUR','USD'].includes(r.currency))throw Error('Invalid quote');
 const fx=r.rehearsal_fx??rate,stock=r.rehearsal_stock??r.stock;
 if(!valid(fx)||fx<=0||!valid(stock)||stock<0)throw Error('Invalid rehearsal');
 if(!['none','hold'].includes(r.constraint)||typeof r.notes!=='string')throw Error('Invalid restriction');
 const note=r.notes.trim();if(note&&!/^HOLD: .+$/i.test(note))throw Error('Unrecognised note; clarify before allocation');
 const held=r.constraint==='hold'||/^HOLD: /i.test(note);
 if(!['yes','no','unknown'].includes(r.planned_promo))throw Error('Invalid promotion status');
 const day=h.weekday[String(weekday)],segment=day.by_promo?.[r.planned_promo],useSegment=segment&&segment.n>=100;
 const target=(useSegment?segment:day)[horizon];if(!valid(target)||target<=0)throw Error('Invalid historical target');
 const gap=Math.max(0,target-stock),score=Math.round(Math.min(gap,r.order_qty)/target*1e6);
 const cost=Math.ceil(r.order_cost/(r.currency==='EUR'?1:fx)*100-1e-8);
 if(!Number.isSafeInteger(cost)||cost<1)throw Error('Invalid cost');
 return {...r,stock_used:stock,fx_used:fx,target,target_source:useSegment?'weekday + observed promotion status':'weekday overall',target_n:(useSegment?segment:day).n,gap,score,cost,eligible:!held&&gap>0&&score>0,held,shortage:gap/target};
 }).sort((a,b)=>a.category<b.category?-1:a.category>b.category?1:0);
 const eligible=rows.filter(r=>r.eligible);
 const candidate=rs=>({categories:rs.map(r=>r.category).sort(),score:rs.reduce((s,r)=>s+r.score,0),cost:rs.reduce((s,r)=>s+r.cost,0)});
 const better=(a,b)=>a.score>b.score||(a.score===b.score&&(a.cost<b.cost||(a.cost===b.cost&&a.categories.join('|')<b.categories.join('|'))));
 let best=candidate([]),feasible=0;
 for(let mask=0;mask<2**eligible.length;mask++){const a=candidate(eligible.filter((_,i)=>mask&(1<<i)));if(a.cost<=cents){feasible++;if(better(a,best))best=a;}}
 const greedy=[];let remaining=cents;
 for(const r of [...eligible].sort((a,b)=>b.shortage-a.shortage||a.cost-b.cost||(a.category<b.category?-1:a.category>b.category?1:0))){if(r.cost<=remaining){greedy.push(r);remaining-=r.cost;}}
 return {rows:rows.map(r=>({...r,decision:best.categories.includes(r.category)?'FUND':r.held?'HOLD':r.gap===0?'NO NEED':'DEFER'})),budget_cents:cents,rate,weekday,horizon,optimised:best,baseline:candidate(greedy),combinations:2**eligible.length,feasible,unused_cents:cents-best.cost};
}
export function fundingCutoff(rows,categories,budget){
 const chosen=rows.filter(r=>categories.includes(r.category)),cap=Math.floor(budget*100+1e-7);
 const fixed=chosen.filter(r=>r.currency==='EUR'||r.rehearsal_fx!=null).reduce((s,r)=>s+Math.ceil(r.order_cost/(r.currency==='EUR'?1:r.rehearsal_fx)*100-1e-8),0);
 const floating=chosen.filter(r=>r.currency==='USD'&&r.rehearsal_fx==null);
 if(!floating.length||fixed>=cap||cap-fixed<floating.length)return null;
 const cost=fx=>fixed+floating.reduce((s,r)=>s+Math.ceil(r.order_cost/fx*100-1e-8),0);
 let lo=0,hi=1;while(cost(hi)>cap){hi*=2;if(!Number.isFinite(hi))return null;}
 for(let i=0;i<80;i++){const m=(lo+hi)/2;if(cost(m)<=cap)hi=m;else lo=m;}
 return Math.ceil(hi*1e6)/1e6;
}
