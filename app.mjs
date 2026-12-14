import {allocate,fundingCutoff} from './engine.mjs';
const CSV='https://docs.google.com/spreadsheets/d/e/2PACX-1vROA_uYh4B8-lYgAPjhw4v_pZEYoLKH7J8VAvvA-3qMvADcOyjz5rRYYQu_UiuGyZhoIbRpwsdyk1b6/pub?gid=0&single=true&output=csv';
const FX='https://api.frankfurter.dev/v2/providers/ecb/rate/eur/usd';
const AI='https://retailpulse-ai.ahmedilyas18187.workers.dev/';
const el=id=>document.getElementById(id);
const money=c=>new Intl.NumberFormat('en-IE',{style:'currency',currency:'EUR'}).format(c/100);
export function parseCSV(text){
 let rows=[],row=[],cell='',quoted=false;
 text=text.replace(/^\uFEFF/,'');
 for(let i=0;i<text.length;i++){let c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(!quoted&&c===','){row.push(cell);cell='';}else if(!quoted&&(c==='\n'||c==='\r')){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(x=>x!==''))rows.push(row);row=[];cell='';}else cell+=c;}
 if(quoted)throw Error('Unclosed CSV quotation');
 row.push(cell);if(row.some(x=>x!==''))rows.push(row);
 const headers=rows.shift();if(!headers||new Set(headers).size!==headers.length)throw Error('Invalid CSV headers');
 const required=['category','stock','order_qty','order_cost','currency','planned_promo','constraint','notes','rehearsal_fx','rehearsal_stock','budget_eur','as_of'];
 if(required.some(k=>!headers.includes(k)))throw Error('Missing operational columns');
 return rows.map(a=>{if(a.length!==headers.length)throw Error('Malformed operational row');const r=Object.fromEntries(headers.map((h,i)=>[h,a[i].trim()]));for(const k of ['stock','order_qty','order_cost','budget_eur','rehearsal_fx','rehearsal_stock']){if(r[k]===''){if(k.startsWith('rehearsal'))r[k]=null;else throw Error('Missing '+k);}else{r[k]=Number(r[k]);if(!Number.isFinite(r[k]))throw Error('Invalid '+k);}}r.constraint=r.constraint.toLowerCase();return r;});
}
async function load(url,type='json'){
 const name=url===CSV?'Operational Google Sheet':url===FX?'ECB exchange rate via Frankfurter':'Historical summary';
 const attempts=url===CSV||url===FX?2:1;
 for(let i=0;i<attempts;i++){
 const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),25000);
 try{const r=await fetch(url,{cache:'no-store',signal:controller.signal});if(!r.ok){const e=Error('HTTP '+r.status);e.permanent=r.status<500&&r.status!==429;throw e;}return await (type==='text'?r.text():r.json());}
 catch(e){if(i===attempts-1||e.permanent)throw Error(name+': '+(controller.signal.aborted?'connection timed out':e.message));}
 finally{clearTimeout(timer);}
 }
}
let lastRenderKey=null;
async function run(){
 if(el('run').disabled)return;el('run').disabled=true;el('status').textContent='Retrieving Google Sheet and ECB exchange rate in parallel… previous results are not current until refresh completes.';el('explanation').textContent='Refreshing live sources and calculating…';document.querySelectorAll('.prompt').forEach(b=>b.setAttribute('aria-disabled','true'));
 try{
 const question=el('question').value.trim();if(!question||question.length>500)throw Error('Enter a question of 1–500 characters.');
 const localHistory=el('historyFile').files[0]; const benchmarkSource=localHistory?'Local aggregate override':'Published derived statistics';
 const [history,csv,fx]=await Promise.all([localHistory?localHistory.text().then(JSON.parse):load('./history.json'),load(CSV,'text'),load(FX)]);
 const rows=parseCSV(csv),budget=rows[0]?.budget_eur;
 if(!Number.isInteger(history.prepared_rows)||history.prepared_rows<100000||!history.categories)throw Error('Historical summary missing required evidence');
 if(rows.some(r=>r.as_of!==rows[0].as_of||!/^\d{4}-\d{2}-\d{2}$/.test(r.as_of)))throw Error('Operational dates inconsistent or invalid');
 if(rows.some(r=>r.budget_eur!==budget))throw Error('Shared budget values disagree.');
 if(fx.base!=='EUR'||fx.quote!=='USD'||!Number.isFinite(fx.rate)||fx.rate<=0||!/^\d{4}-\d{2}-\d{2}$/.test(fx.date))throw Error('Invalid live FX response.');
 const parts=new Intl.DateTimeFormat('en-IE',{timeZone:'Europe/Dublin',weekday:'short'}).format(new Date());const weekday=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].indexOf(parts);
 const settings={rate:fx.rate,budget,weekday,horizon:el('horizon').value};
 const age=(Date.now()-Date.parse(fx.date+'T00:00:00Z'))/86400000;if(age>5||age< -1)throw Error('FX rate unexpectedly stale or future dated');
 const answer=allocate(history,rows,settings);
 const rehearsal=rows.some(r=>r.rehearsal_fx!==null||r.rehearsal_stock!==null);
 const scope=/procurement|budget|allocation|fund|categor|stock|supplier|exchange|currency|promotion|histor|sales|demand|optimis|optimiz|beverage|grocery|cleaning|dairy|bakery|personal care|frozen|eggs|what if|weekend|threshold|shortage/i.test(question);
 el('status').textContent='ECB rate '+fx.rate+' USD/EUR · published '+fx.date+' · '+(rehearsal?'REHEARSAL — overrides active':'Normal mode')+' · operational date '+rows[0].as_of+' · '+parts+' / '+settings.horizon.toUpperCase()+' · '+benchmarkSource;
 el('retrievalTime') && (el('retrievalTime').textContent='Sources retrieved '+new Date().toLocaleString('en-IE',{timeZone:'Europe/Dublin'})+' Dublin time');
 if(!scope){el('status').textContent+=' · Outside-scope question; previous allocation not refreshed.';el('explanation').textContent='Outside scope. Ask about FMCG procurement allocation or the supplied historical evidence.';return;}
 const cutoff=fundingCutoff(rows,answer.optimised.categories,budget);
 const renderKey=JSON.stringify({history,rows,settings,rateDate:fx.date,benchmarkSource});
 const changed=renderKey!==lastRenderKey;
 if(changed){
 el('summary').textContent='Recommended: '+(answer.optimised.categories.join(', ')||'No purchases')+' | Spending '+money(answer.optimised.cost)+' | Baseline '+money(answer.baseline.cost)+' | Difference '+money(answer.optimised.cost-answer.baseline.cost)+' | Unspent '+money(answer.unused_cents);
 const fragment=document.createDocumentFragment();for(const r of answer.rows){const tr=document.createElement('tr');for(const v of [r.category,r.stock_used,r.target.toFixed(2),r.currency+' '+r.order_cost,money(r.cost),r.decision,r.decision==='FUND'?'Selected by maximum total target-gap relief':r.decision==='HOLD'?'Supplier restriction: '+(r.notes||r.constraint):r.decision==='NO NEED'?'Stock meets historical target':'Not selected in the highest-scoring affordable basket']){const td=document.createElement('td');td.textContent=v;tr.append(td);}fragment.append(tr);}el('rows').replaceChildren(fragment);
 const evidence={display_budget_eur:answer.budget_cents/100,display_optimised_spend_eur:answer.optimised.cost/100,display_baseline_spend_eur:answer.baseline.cost/100,display_additional_spend_eur:(answer.optimised.cost-answer.baseline.cost)/100,display_unspent_eur:answer.unused_cents/100,display_score_uplift_pct:answer.baseline.score?(answer.optimised.score/answer.baseline.score-1)*100:null,rate:fx.rate,rate_date:fx.date,operational_date:rows[0].as_of,benchmark_source:benchmarkSource,benchmark_weekday:parts,benchmark_horizon:settings.horizon,history_source:history.source,history_source_url:history.source_url||'https://www.kaggle.com/competitions/store-sales-time-series-forecasting/data',history_sha256:history.source_sha256,rehearsal,allocation:answer.optimised,baseline:answer.baseline,rows:answer.rows.map(({category,target,target_source,target_n,stock_used,fx_used,cost,decision,score})=>({category,target,target_source,target_n,stock_used,fx_used,cost,decision,score})),budget_cents:answer.budget_cents,combinations:answer.combinations,funding_cutoff:cutoff,cutoff_meaning:'Minimum rate for current selected basket to remain affordable, not necessarily the next optimal switch.',score_unit:'millionths of relative shortage reduction; costs in euro cents',historical_insights:{raw_rows:history.raw_rows,prepared_rows:history.prepared_rows,date_min:history.date_min,date_max:history.date_max,categories:Object.fromEntries(Object.entries(history.categories).map(([k,v])=>[k,{n:v.n,p75:v.p75,p90:v.p90,promo_pct:v.promo_pct,matched_pct:v.matched_pct,matched_strata:v.matched_strata,weekend_pct:v.weekend_pct,late_exceed_pct:v.late_exceed_pct}]))}};
 el('evidence').textContent=JSON.stringify(evidence,null,2);
 document.dispatchEvent(new CustomEvent('retailpulse:result',{detail:{history,rows,settings,answer}}));lastRenderKey=renderKey;}
 const q=question.toLowerCase(); const historicalCategory=Object.keys(history.categories).find(k=>q.includes(k.toLowerCase()))||(/grocery/.test(q)?'GROCERY I':/bakery|bread/.test(q)?'BREAD/BAKERY':/frozen/.test(q)?'FROZEN FOODS':/beverage|drink/.test(q)?'BEVERAGES':null)||'BEVERAGES'; const h=history.categories[historicalCategory];
 const fmt=v=>Number.isFinite(v)?v.toFixed(2):'unavailable';
 const scenarios=[.9,1,1.05].map(m=>{const rate=fx.rate*m,a=allocate(history,rows,{...settings,rate});return {rate,categories:a.optimised.categories,spend_eur:a.optimised.cost/100};});
 let facts=/exchange|currency|what if/.test(q)?'USD supplier costs equal the USD quotation divided by USD per EUR, rounded up to cents. EUR quotes remain fixed. A stronger euro reduces USD costs. Holding other inputs fixed (including any row overrides):\n'+scenarios.map(x=>x.rate.toFixed(6)+': '+x.categories.join(', ')+'; '+money(Math.round(x.spend_eur*100))).join('\n'):/promotion/.test(q)?historicalCategory+': unadjusted observed sales difference '+fmt(h.promo_pct)+'%; matched difference '+fmt(h.matched_pct)+'%. Matching by store, year, month and weekday reduces confounding but does not establish causality.':/weekend/.test(q)?historicalCategory+': weekend versus weekday observed sales difference '+fmt(h.weekend_pct)+'%. The weekday-specific demand benchmark is used in the allocation.':'Recommended basket: '+answer.optimised.categories.join(', ')+'. Spend '+money(answer.optimised.cost)+' of '+money(answer.budget_cents)+'. Traditional spend '+money(answer.baseline.cost)+'. Unspent '+money(answer.unused_cents)+'. The engine maximises relative shortage reduction within budget, not profit.';
 const aliases={'BEVERAGES':/beverage|drink/,'GROCERY I':/grocery/,'CLEANING':/cleaning/,'DAIRY':/dairy/,'BREAD/BAKERY':/bread|bakery/,'PERSONAL CARE':/personal care/,'FROZEN FOODS':/frozen/,'EGGS':/\beggs?\b/};
 const selected=answer.rows.filter(r=>aliases[r.category]?.test(q));
 if(selected.length===1&&!/exchange|currency|what if|promotion|weekend/.test(q)){
 const r=selected[0];
 facts=r.category+': '+r.decision+'. Stock '+fmt(r.stock_used)+'; '+settings.horizon.toUpperCase()+' target '+fmt(r.target)+'; unmet quantity '+fmt(r.gap)+'; full supplier order '+fmt(r.order_qty)+' units at '+money(r.cost)+'. Individual shortage-reduction contribution '+(r.score/1e6).toFixed(4)+'.';
 if(r.decision==='DEFER'){
 const others=answer.rows.filter(x=>x.eligible&&x.category!==r.category);
 let best=null;for(let mask=0;mask<2**others.length;mask++){const chosen=[r,...others.filter((_,i)=>mask&(1<<i))];const cost=chosen.reduce((a,x)=>a+x.cost,0),score=chosen.reduce((a,x)=>a+x.score,0);if(cost<=answer.budget_cents&&(!best||score>best.score||(score===best.score&&cost<best.cost)))best={cost,score,categories:chosen.map(x=>x.category)};}
 facts+='\n'+(best?'Best feasible basket if this category must be funded: '+best.categories.join(', ')+'. Spend '+money(best.cost)+'; total shortage-reduction score '+(best.score/1e6).toFixed(4)+'. Recommended basket score '+(answer.optimised.score/1e6).toFixed(4)+'. '+(best.score<answer.optimised.score?'Forcing this purchase reduces the total modelled benefit.':'The recommended basket wins by the documented tie-break rules.'):'No feasible basket can include this order within the budget.');
 }else if(r.decision==='NO NEED'){facts+=' Stock already meets the benchmark.';}else if(r.decision==='HOLD'){facts+=' A purchasing restriction excludes this category.';}else{facts+=' The category belongs to the highest-scoring feasible basket selected by the engine.';}
 facts+=' Human approval required; modelled shortage reduction is not profit.';
 }
 const isFX=/exchange|currency|what if/.test(q),isPromo=/promotion/.test(q);
 if(isFX){const live=scenarios[1],strong=scenarios[2],weak=scenarios[0]; const changes=x=>JSON.stringify(x.categories)!==JSON.stringify(live.categories);const describe=x=>{const added=x.categories.filter(c=>!live.categories.includes(c)),removed=live.categories.filter(c=>!x.categories.includes(c));return changes(x)?'adds '+(added.join(', ')||'none')+'; removes '+(removed.join(', ')||'none'):'keeps the same categories';};facts+='\nVerified conclusion: Compared with the live-rate basket, the weaker-euro scenario '+describe(weak)+'. The stronger-euro scenario '+describe(strong)+'. Reassess the basket when exchange rates move.';}
 el('explanation').textContent=facts+'\n\nPreparing AI management guidance…';
 try{
 let data,commentary='',attempts=0,totalInput=0,totalOutput=0;
 for(let attempt=0;attempt<2;attempt++){
 attempts++;
 try{
 const response=await fetch(AI,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question:'Write ONE concise plain-text sentence of management caution based only on the supplied verified facts. Do not recalculate, add numbers, propose orders or infer causality. Topic: '+question.slice(0,200),evidence:{verified_facts:facts}}),signal:AbortSignal.timeout(20000)});
 if(!response.ok){const err=Error('AI HTTP '+response.status);err.retryable=response.status>=500;throw err;}
 data=await response.json();totalInput+=Number(data.usage?.prompt_tokens)||0;totalOutput+=Number(data.usage?.completion_tokens)||0;
 commentary=typeof data.answer==='string'?data.answer.trim():'';
 if(!commentary){const err=Error('Empty AI response');err.retryable=true;throw err;}
 break;
 }catch(e){if(attempt===1||!e.retryable)throw e;await new Promise(r=>setTimeout(r,300));}
 }
 const restricted=isFX||isPromo;
 const guidance=restricted?(isFX?'Review the calculated scenario baskets and confirm the applicable supplier exchange rate before approving orders.':'Treat the matched and unadjusted differences as descriptive evidence; validate promotion plans before approving purchases.'):commentary.replace(/\*\*/g,'');
 el('explanation').textContent=facts+'\n\n'+(restricted?'Management guidance (rule-based safeguard):':'AI management guidance (advisory):')+'\n'+guidance+'\n\nModel: '+data.model+' · Attempts: '+attempts+' · Reported input tokens: '+totalInput+' · Reported output tokens: '+totalOutput+(restricted?' · AI output withheld for factual consistency':'')+'\nHuman approval required.';
 }catch(e){el('explanation').textContent=facts+'\n\nAI commentary unavailable: '+e.message+'. Verified calculation remains available. Human approval required.';}
 }catch(e){if(el('retrievalTime'))el('retrievalTime').textContent='Source refresh unsuccessful; no current recommendation.';el('status').textContent='Stopped: '+e.message+'. Previous results, if shown, are stale; do not approve them.';el('explanation').textContent='Refresh failed. No new recommendation.';lastRenderKey=null;document.dispatchEvent(new Event('retailpulse:reset'));el('summary').textContent='No valid current recommendation.';el('rows').replaceChildren();el('evidence').textContent='';}finally{el('run').disabled=false;document.querySelectorAll('.prompt').forEach(b=>b.removeAttribute('aria-disabled'));}
}
if(typeof document!=='undefined')el('run').addEventListener('click',run);
