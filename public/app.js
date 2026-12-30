const $=s=>document.querySelector(s),start=$('#begin'),end=$('#finish'),connect=$('#connect')
const today=new Date().toISOString().slice(0,10)
start.value=today.slice(0,8)+'01'
end.value=today
start.max=end.max=today
let linked=false,busy=false
async function api(action,params={}){
 const response=await fetch('/api/app',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...params})})
 if(!response.headers.get('content-type')?.includes('application/json'))throw Error('Server unavailable. Try a shorter range or check deployment settings.')
 const result=await response.json()
 if(!response.ok)throw Error(result.error)
 return result
}
async function company(action='company'){
 if(busy)return
 busy=true
 $('#check').disabled=connect.disabled=true
 const msg=$('#notice')
 msg.textContent='Checking QuickBooks…'
 try{
 const result=await (navigator.locks ? navigator.locks.request("gatp-qbo",()=>api(action)) : api(action))
 if(result.url){location.assign(result.url);return}
 linked=result.connected
 $('#company').textContent=linked?result.name:'—'
 $('#realm').textContent=linked?result.realm:'—'
 $('#state').textContent=linked?'Connected':'Not connected'
 $('#state').className=linked?'':'neutral'
 connect.textContent=linked?'Disconnect':'Connect to QuickBooks'
 msg.textContent=outcome||(linked?'Connection verified.':'Connect to authorize a QuickBooks company.')
 outcome=''
 }catch(e){
 msg.textContent=e.message
 $('#state').textContent='Unverified'
 $('#state').className='warn'

 }finally{busy=false;$('#check').disabled=connect.disabled=false}
}
let outcome=new Map([['failed','Authorization failed. Check your Intuit configuration.'],['cancelled','Connection cancelled.'],['expired','Connection request expired. Try again.']]).get(new URLSearchParams(location.search).get('result'))
if(location.search)history.replaceState(null,'','/'+location.hash)
$('#check').onclick=()=>company()
connect.onclick=()=>{
 if(!linked||confirm('Revoke access through Intuit? This may affect other sessions for this company.'))company(linked?'disconnect':'connect')
}
function route(){
 const q=location.hash==='#quickbooks'
 $('#payments').hidden=q
 $('#books').hidden=!q
 document.querySelectorAll('nav a').forEach((a,i)=>i===+q?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current'))
 if(q)company()
}
onhashchange=route
addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
const money=c=>(c/100).toLocaleString('en-US',{style:'currency',currency:'USD'})
const summary=$('#summary')
const scope=$('#scope'),progress=$('#progress'),test=$('#test')
const exportsList=[$('#csv'),$('#xlsx')]
const showMode=mode=>{
 $('#mode').textContent=mode==='sandbox'?'Sandbox · Test account':'Production · Live account'
 $('#mode').className=mode==='sandbox'?'warn':''
}
api('environment').then(r=>showMode(r.mode)).catch(e=>$('#mode').textContent=e.message)
test.onclick=async()=>{
 test.disabled=true
 $('#diagnosis').textContent='Checking credentials and settlement reporting…'
 $('#authStatus').textContent=$('#reportStatus').textContent='Checking…'
 try{
  const r=await api('diagnose')
  showMode(r.mode)
  $('#authStatus').textContent=r.authentication
  $('#reportStatus').textContent=r.reporting
  $('#diagnosis').textContent=r.error||'Connected. Select a date range to review transactions.'
 }catch(e){
  $('#diagnosis').textContent=e.message
  $('#authStatus').textContent=$('#reportStatus').textContent='Unverified'
 }finally{
  $('#checked').textContent=new Date().toLocaleTimeString()
  test.disabled=false
 }
}
let reportRows=[],filename=''
const cache=new Map()
function clearReport(){
 reportRows=[]
 cache.clear()
 $('table').hidden=true
 $('tbody').replaceChildren()
 exportsList.forEach(b=>b.disabled=true)
 const pending=scope.value==='unsettled'
 $('#hint').textContent=(pending?'Submission date · Only transactions still in the unsettled list.':'Settlement date · Payments and refunds.')+' UTC · Up to 31 days.'
 summary.textContent='Select dates and review transactions to load a report.'
 progress.textContent=''
}
scope.onchange=start.oninput=end.oninput=clearReport
clearReport()
function lockReport(active){
 for(const el of [start,end,scope,$('#filter button'),$('#full')])el.disabled=active
 exportsList.forEach(b=>b.disabled=active||!reportRows.length)
}
function extra(id){
 if(!cache.has(id))cache.set(id,api('details',{id}).then(r=>r.fields).catch(e=>{cache.delete(id);throw e}))
 return cache.get(id)
}
const record=r=>({'Transaction ID':r.id,'Submitted UTC':r.submitted,'Settled UTC':r.settled,'Batch ID':r.batch==null?'':String(r.batch),'Invoice reference':r.invoice,Customer:r.customer,Status:r.status,'Amount USD':r.cents==null?'':r.cents/100})
const modal=$('#detail')
$('#close').onclick=()=>modal.close()
async function inspect(r){
 const fields=$('#fields')
 $('#detailTitle').textContent='Transaction '+r.id
 fields.textContent='Loading details…'
 modal.showModal()
 const current=extra(r.id)
 try{
  const info=await current
  if(!modal.open||$('#detailTitle').textContent!=='Transaction '+r.id)return
  fields.replaceChildren()
  for(const [k,v] of Object.entries({...record(r),...info})){
   if(v==null||v==='')continue
   const term=document.createElement('dt'),value=document.createElement('dd')
   term.textContent=k
   value.textContent=v
   fields.append(term,value)
  }
 }catch(e){if($('#detailTitle').textContent==='Transaction '+r.id)fields.textContent=e.message}
}
function render(rows,pending){
 let total=0
 $('#dateLabel').textContent=pending?'Submitted':'Settled'
 for(const r of rows){
  const row=$('tbody').insertRow()
  row.insertCell().textContent=(pending?r.submitted:r.settled)?.slice(0,10)
  const link=document.createElement('button')
  link.className='ref'
  link.textContent=r.id
  link.onclick=()=>inspect(r)
  row.insertCell().append(link)
  const status=r.status?.replace(/([a-z])([A-Z])/g,'$1 $2')
  for(const v of [r.invoice,r.customer,status,r.cents==null?'—':money(r.cents)])row.insertCell().textContent=v||'—'
  total+=r.cents??0
 }
 $('tfoot').hidden=pending
 $('#total').textContent=money(total)
 $('table').hidden=!rows.length
}
$('#filter').onsubmit=async e=>{
 e.preventDefault()
 clearReport()
 lockReport(true)
 summary.textContent='Reading transactions from Authorize.net…'
 try{
  const params={start:start.value,end:end.value,scope:scope.value}
  const {rows,mode}=await api('review',params)
  showMode(mode)
  filename=[mode,params.scope,params.start,params.end].join('-')
  render(rows,params.scope==='unsettled')
  reportRows=rows
  summary.textContent=rows.length?rows.length+' transactions · USD · Select a transaction ID for details.':'No matching '+params.scope+' transactions for these dates in '+mode+'.'
 }catch(err){summary.textContent=err.message}
 finally{lockReport(false)}
}
const detailKeys=["Invoice","Order description","Customer email","Customer ID","Payment method","Transaction type","Authorized USD","Tax USD","Shipping USD","Duty USD","Discount USD","Subtotal USD","Items · ID / name / quantity / unit price"]
for(const button of exportsList)button.onclick=async()=>{
 lockReport(true)
 progress.textContent=''
 try{
  const output=[]
  for(const row of reportRows){
   const data=record(row)
   if($('#full').checked){
    progress.textContent='Loading details '+(output.length+1)+' of '+reportRows.length
    const info=await extra(row.id)
    for(const key of detailKeys)data[key]=info[key]??""
   }
   output.push(data)
  }
  downloadReport(filename,button.id,output)
  progress.textContent='Download prepared.'
 }catch(e){progress.textContent='Download stopped. '+e.message}
 finally{lockReport(false)}
}
route()
