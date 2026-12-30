import {randomBytes,createCipheriv,createDecipheriv,createHash} from 'node:crypto'
const env=process.env
function fail(message,status=502){throw Object.assign(new Error(message),{publicMessage:message,status})}
function need(...keys){
 for(const key of keys) if(!env[key])fail('Configure '+key+' on the server.',503)
}
const digest=s=>createHash('sha256').update(s).digest()
const nonce=()=>randomBytes(32).toString('hex')
function seal(data){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',digest(env.APP_KEY),iv)
 return Buffer.concat([iv,cipher.update(JSON.stringify(data)),cipher.final(),cipher.getAuthTag()]).toString('base64url')
}
function open(value){
 try{
  const b=Buffer.from(value,'base64url'),d=createDecipheriv('aes-256-gcm',digest(env.APP_KEY),b.subarray(0,12))
  d.setAuthTag(b.subarray(-16))
  return JSON.parse(Buffer.concat([d.update(b.subarray(12,-16)),d.final()]))
 }catch{return null}
}
async function request(url,options){
 return fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(14000)})
}
const callback=()=>new URL('/api/app',env.APP_URL.trim()).href
async function token(params,realm,save){
 const revoke=!!params.token
 const endpoint=revoke?'https://developer.api.intuit.com/v2/oauth2/tokens/revoke':'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer'
 const r=await request(endpoint,{
 method:'POST',headers:{Authorization:'Basic '+Buffer.from(env.QBO_CLIENT_ID+':'+env.QBO_CLIENT_SECRET).toString('base64'),Accept:'application/json','Content-Type':revoke?'application/json':'application/x-www-form-urlencoded'},
 body:revoke?JSON.stringify(params):new URLSearchParams(params)})
 if(!r.ok){
 const body=await r.json().catch(()=>null)
 const code=['invalid_grant','invalid_client','invalid_request','unauthorized_client','invalid_scope','unsupported_grant_type'].includes(body?.error)?body.error:'unknown'
 // Never log tokens, codes, headers, callback queries, or provider response bodies.
 console.warn('QuickBooks OAuth request failed',{operation:revoke?'revoke':params.grant_type,status:r.status,code})
 if(!revoke&&params.refresh_token&&r.status===400&&code==='invalid_grant'){
 save(null);fail('Authorization expired. Connect again.',409)}
 if(code==='invalid_client'||code==='unauthorized_client')fail('Intuit rejected the app credentials. Verify the production Client ID and Secret.')
 fail('Intuit authorization failed (HTTP '+r.status+', '+code+'). Check production credentials and consent.')}
 if(revoke)return
 const t=await r.json()
 if(!t.access_token||!t.refresh_token||!Number(t.expires_in))fail('Incomplete Intuit response.')
 const entry={realm,access:t.access_token,refresh:t.refresh_token,expires:Date.now()+t.expires_in*1000}
 save(entry)
 return entry
}
async function company(disconnect,c,save){
 if(!c)return {connected:false}
 if(disconnect){
 await token({token:c.refresh})
 save(null)
 return {connected:false}
 }
 const refresh=()=>token({grant_type:'refresh_token',refresh_token:c.refresh},c.realm,save)
 if(c.expires<Date.now()+120000)c=await refresh()
 const read=()=>request('https://quickbooks.api.intuit.com/v3/company/'+c.realm+'/companyinfo/'+c.realm,{headers:{Authorization:'Bearer '+c.access,Accept:'application/json'}})
 let r=await read()
 if(r.status===401){c=await refresh();r=await read()}
 if(!r.ok)fail('Unable to verify company access. Check Intuit permissions.')
 const name=(await r.json()).CompanyInfo?.CompanyName
 if(!name)fail('Missing company information.')
 return {connected:true,name,realm:c.realm}
}
function gateway(){
 const mode=env.AUTHORIZE_NET_ENVIRONMENT?.trim()
 if(!['sandbox','production'].includes(mode))fail('Set AUTHORIZE_NET_ENVIRONMENT to sandbox or production.',503)
 return mode
}
async function report(method,params={}){
 const mode=gateway()
 need('AUTHORIZE_NET_API_LOGIN_ID','AUTHORIZE_NET_TRANSACTION_KEY')
 const host=mode==='sandbox'?'apitest.authorize.net':'api.authorize.net'
 const merchantAuthentication={name:env.AUTHORIZE_NET_API_LOGIN_ID.trim(),transactionKey:env.AUTHORIZE_NET_TRANSACTION_KEY.trim()}
 const r=await request('https://'+host+'/xml/v1/request.api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({[method]:{merchantAuthentication,...params}})})
 if(!r.ok)fail('Authorize.net unavailable. HTTP '+r.status)
 const data=await r.json()
 if(data.messages?.resultCode==='Ok')return data
 const code=data.messages?.message?.[0]?.code
 if(code==='I00004'&&method.includes('List'))return {}
 if(code==='E00007')fail('E00007 · Authorize.net rejected the '+mode+' credentials. Verify the API Login ID and Transaction Key belong to the same '+mode+' account, then redeploy.')
 fail('Authorize.net '+method+' failed ('+(code||'unknown')+'). Check API access.')
}
export async function diagnose(){
 const result={mode:gateway(),authentication:'Checking',reporting:'Not tested'}
 try{
  await report('authenticateTestRequest')
  result.authentication='Verified'
  const today=new Date().toISOString().slice(0,10)
  await batches(today,today)
  result.reporting='Verified'
 }catch(e){
  if(result.authentication==='Verified')result.reporting='Failed'
  else result.authentication='Failed'
  result.error=e.publicMessage||'Could not reach Authorize.net. Try again.'
 }
 return result
}
async function batches(start,end){
 const data=await report('getSettledBatchListRequest',{includeStatistics:false,firstSettlementDate:start+'T00:00:00Z',lastSettlementDate:end+'T23:59:59Z'})
 return data.batchList??[]
}
export async function details(id){
 if(typeof id!=='string'||!/^\d{1,30}$/.test(id))fail('Invalid transaction ID.',400)
 const {transaction:t}=await report('getTransactionDetailsRequest',{transId:id})
 if(!t||String(t.transId)!==id)fail('Transaction details unavailable.')
 const items=t.lineItems?.lineItem??t.lineItems??[]
 return {fields:{
  'Invoice':t.order?.invoiceNumber,'Order description':t.order?.description,
  'Customer email':t.customer?.email,'Customer ID':t.customer?.id,
  'Payment method':t.payment?.creditCard?.cardType||(t.payment?.bankAccount?'Bank account':undefined),
  'Transaction type':t.transactionType,'Authorized USD':t.authAmount,
  'Tax USD':t.tax?.amount,'Shipping USD':t.shipping?.amount,'Duty USD':t.duty?.amount,
  'Discount USD':t.discountAmount??t.discount?.amount,'Subtotal USD':t.subtotal,
  'Items · ID / name / quantity / unit price':(Array.isArray(items)?items:[items]).map(i=>[i.itemId,i.name,i.quantity,i.unitPrice].map(v=>v??'—').join(' / ')).join('\n')
 }}
}
export async function review({start,end,scope='settled'}){
 for(const d of [start,end])if(typeof d!=='string'||!/^\d{4}-\d\d-\d\d$/.test(d)||!Number.isFinite(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d)fail('Choose valid dates.',400)
 if(start>end||Date.parse(end)-Date.parse(start)>=31*86400000)fail('Select 1–31 calendar days.',400)
 if(!['settled','unsettled'].includes(scope))fail('Choose a valid report.',400)
 const pending=scope==='unsettled'
 const rows=[],deadline=Date.now()+38000
 const groups=pending?[null]:await batches(start,end)
 for(const batch of groups){
  if(!pending&&batch.settlementState!=='settledSuccessfully')continue
  let count=0
  const seen=new Set()
  for(let offset=1;;offset++){
   if(Date.now()>deadline||rows.length>=7000)fail('Report too large. Choose fewer days.',422)
   const paging={limit:1000,offset}
   const page=pending?await report('getUnsettledTransactionListRequest',{paging}):await report('getTransactionListRequest',{batchId:String(batch.batchId),paging})
   const transactions=page.transactions??[]
   for(const t of transactions){
    const id=String(t.transId)
    if(seen.has(id))fail('Transactions changed during paging. Refresh the report.')
    seen.add(id)
    const status=t.transactionStatus
    const submitted=t.submitTimeUTC?.slice(0,10)
    if(pending&&(!submitted||submitted<start||submitted>end))continue
    if(!pending&&!['refundSettledSuccessfully','settledSuccessfully'].includes(status))continue
    const value=pending?t.authAmount??t.settleAmount:t.settleAmount
    const refund=/refund/i.test(status)
    const cents=value==null?null:Math.round(Math.abs(Number(value))*100)*(refund?-1:1)
    if((!pending&&cents===null)||(cents!==null&&!Number.isSafeInteger(cents)))fail('Invalid transaction amount.')
    rows.push({id,submitted:t.submitTimeUTC,settled:batch?.settlementTimeUTC,batch:batch?.batchId,invoice:t.invoiceNumber,
     customer:[t.firstName,t.lastName].filter(Boolean).join(' '),status,cents})
   }
   count+=transactions.length
   if(page.totalNumInResultSet!=null?count>=Number(page.totalNumInResultSet):transactions.length<1000)break
   if(!transactions.length)fail('Incomplete transaction list.')
  }
 }
 const date=pending?'submitted':'settled'
 rows.sort((a,b)=>String(b[date]).localeCompare(String(a[date])))
 return {rows,mode:gateway()}
}
export default async function handler(req,res){
 res.setHeader('Cache-Control','private, no-store')
 const send=(data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data))}
 const redirect=reason=>{res.writeHead(303,{Location:'/?result='+reason+'#quickbooks'});res.end()}
 const get=req.method==='GET'
 try{
 need('APP_URL','APP_KEY')
 const url=env.APP_URL.trim()
 const invalidUrl=()=>fail('Set APP_URL to the HTTPS site address without a path, query or fragment.',503)
 if(!URL.canParse(url))invalidUrl()
 const origin=new URL(url)
 const local=['localhost','127.0.0.1'].includes(origin.hostname)
 if((url!==origin.origin&&url!==origin.origin+'/')||(origin.protocol!=='https:'&&!(local&&origin.protocol==='http:')))invalidUrl()
 if(env.APP_KEY.trim().length<32)fail('APP_KEY is too short. Use a random 64-character hexadecimal key in Vercel and redeploy.',503)
 if(req.headers.host!==origin.host)fail('Use the configured application domain.',403)
 if(!get&&(req.method!=='POST'||req.headers.origin!==origin.origin||req.headers['content-type']?.split(';')[0]!=='application/json'))fail('Invalid request.',403)
 const body=req.body||{},action=get?'callback':body.action
 const cookie=(value,seconds)=>res.setHeader('Set-Cookie','gatp_qbo='+value+'; Path=/api/app; HttpOnly; SameSite=Lax; Max-Age='+seconds+(origin.protocol==='https:'?'; Secure':''))
 // Deployment protection must cover the production domain before enabling financial access.
 if((origin.protocol==='https:'||env.VERCEL)&&env.PROTECTED_DEPLOYMENT_CONFIRMED!=='true')
  fail('Enable Vercel Authentication for all deployments, then confirm protection in server settings.',503)
 if(action==='environment')return send({mode:gateway()})
 if(action==='diagnose')return send(await diagnose())
 if(action==='details')return send(await details(body.id))
 if(action==='review')return send(await review(body))
 need('QBO_CLIENT_ID','QBO_CLIENT_SECRET')
 const stored=open(req.headers.cookie?.match(/(?:^|; *)gatp_qbo=([^;]+)/)?.[1])
 const session=stored?.until>Date.now()&&stored.client===env.QBO_CLIENT_ID?stored:null
 const current=session?.realm?session:null
 const save=(data,seconds=8*3600)=>{
  if(!data)return cookie('',0)
  const value=seal({...data,client:env.QBO_CLIENT_ID,until:Date.now()+seconds*1000})
  if(value.length>3900)fail('QuickBooks session exceeds browser cookie limit.')
  cookie(value,seconds)
 }
 if(action==='connect'){
 if(current)fail('Disconnect the existing company first.',409)
 const state=nonce()
 save({state},600)
 return send({url:'https://appcenter.intuit.com/connect/oauth2?'+new URLSearchParams({client_id:env.QBO_CLIENT_ID,response_type:'code',scope:'com.intuit.quickbooks.accounting',redirect_uri:callback(),state})})
 }
 if(get){
 const q=new URL(req.url,origin).searchParams,state=q.get('state'),realm=q.get('realmId')
 if(!session?.state||session.state!==state)return redirect('expired')
 save(null)
 if(!q.get('code')||!/^\d+$/.test(realm))return redirect('cancelled')
 await token({grant_type:'authorization_code',code:q.get('code'),redirect_uri:callback()},realm,save)
 return redirect('success')
 }
 if(['company','disconnect'].includes(action))return send(await company(action==='disconnect',current,save))
 fail('Unknown operation.',400)
 }catch(e){
 if(get)return redirect('failed')
 send({error:e.publicMessage||'Service unavailable. Retry or check server settings.'},e.status||502)
 }
}

