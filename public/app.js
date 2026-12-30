const $=s=>document.querySelector(s),login=$('#login'),start=$('#begin'),end=$('#finish'),connect=$('#connect')
const today=new Date().toISOString().slice(0,10)
start.value=today.slice(0,8)+'01'
end.value=today
start.max=end.max=today
let linked=false,ready=false,busy=false
async function api(action,params={}){
 const response=await fetch('/api/app',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...params})})
 if(response.status===401&&ready){location.reload();throw Error('Session expired')}
 if(!response.headers.get('content-type')?.includes('application/json'))throw Error('Server unavailable. Try a shorter range or check deployment settings.')
 const result=await response.json()
 if(!response.ok)throw Error(result.error)
 return result
}
async function company(action='company'){
 if(busy)return
 busy=true
 connect.disabled=true
 const msg=$('#notice')
 msg.textContent='Checking QuickBooks…'
 try{
 const result=await api(action)
 if(result.url){location.assign(result.url);return}
 linked=result.connected
 $('#company').textContent=linked?result.name+' · '+result.realm:'No company selected'
 $('#state').textContent=linked?'Connected':'Disconnected'
 $('#state').className=linked?'':'warn'
 connect.textContent=linked?'Disconnect':'Connect to QuickBooks'
 msg.textContent=outcome||''
 outcome=''
 }catch(e){
 msg.textContent=e.message
 $('#state').textContent='Unverified'
 $('#state').className='warn'
 connect.textContent='Retry'
 }finally{busy=false;connect.disabled=false}
}
let outcome=new Map([['failed','Authorization failed. Check your Intuit configuration.'],['cancelled','Connection cancelled.'],['expired','Connection request expired. Try again.']]).get(new URLSearchParams(location.search).get('result'))
if(location.search)history.replaceState(null,'','/'+location.hash)
connect.onclick=()=>{
 if(connect.textContent==='Retry')return company()
 if(!linked||confirm('Disconnect this company for everyone in this workspace?'))company(linked?'disconnect':'connect')
}
function route(){
 const q=location.hash==='#quickbooks'
 $('#payments').hidden=q
 $('#books').hidden=!q
 document.querySelectorAll('nav a').forEach((a,i)=>i===+q?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current'))
 if(q&&ready)company()
}
onhashchange=route
function enter(){ready=true;login.close();route()}
login.oncancel=e=>e.preventDefault()
$('#auth').onsubmit=async e=>{
 e.preventDefault()
 try{await api('login',{password:$('#password').value});$('#password').value='';enter()}
 catch(err){$('#error').textContent=err.message}
}
$('#logout').onclick=async()=>{try{await api('logout');location.reload()}catch(e){alert(e.message)}}
addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
const money=c=>(c/100).toLocaleString('en-US',{style:'currency',currency:'USD'})
const summary=$('#summary')
summary.textContent='Select a date range of up to 31 days to load transactions.'
$('#filter').onsubmit=async e=>{
 e.preventDefault()
 const button=$('#filter button')
 button.disabled=true
 $('table').hidden=$('#empty').hidden=true
 $('tbody').replaceChildren()
 summary.textContent='Reading settled batches from Authorize.net…'
 const dates={start:start.value,end:end.value}
 try{
 const {rows}=await api('review',dates)
 let total=0
 for(const row of rows){
 const tr=$('tbody').insertRow()
 total+=row[4]
 row.forEach((v,i)=>{
 const cell=tr.insertCell()
 if(i===3){
 const tag=document.createElement('span')
 tag.textContent=v
 if(v==='Refund')tag.className='warn'
 cell.append(tag)
 }else cell.textContent=i===4?money(v):v
 })
 }
 $('#total').textContent=money(total)
 $('table').hidden=!rows.length
 $('#empty').hidden=!!rows.length
 summary.textContent=dates.start+' – '+dates.end+' · '+rows.length+' transactions'
 }catch(err){summary.textContent=err.message}
 finally{button.disabled=false}
}
login.showModal()
api('session').then(enter).catch(e=>$('#error').textContent=e.message)
