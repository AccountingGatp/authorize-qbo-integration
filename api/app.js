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
async function redis(...command){
 need('UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN')
 if(!env.UPSTASH_REDIS_REST_URL.startsWith('https://')) fail('Redis requires HTTPS.')
 const r=await request(env.UPSTASH_REDIS_REST_URL,{method:'POST',headers:{Authorization:'Bearer '+env.UPSTASH_REDIS_REST_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(command)})
 const result=await r.json()
 if(!r.ok||result.error)fail('Connection storage unavailable.')
 return result.result
}
const key='gatp:qbo', lock=key+':lock'
async function exclusive(work){
 const id=nonce()
 if(!await redis('SET',lock,id,'NX','EX',90))fail('QuickBooks is busy. Retry shortly.',409)
 try{return await work()}finally{
 await redis('EVAL',"if redis.call('get',KEYS[1]) == ARGV[1] then return redis.call('del',KEYS[1]) end return 0",1,lock,id)
 }
}
const callback=()=>env.APP_URL+'/api/app'
async function token(params,realm){
 const revoke=!!params.token
 const r=await request('https://developer.api.intuit.com/v2/oauth2/'+(revoke?'tokens/revoke':'tokens/bearer'),{
 method:'POST',headers:{Authorization:'Basic '+Buffer.from(env.QBO_CLIENT_ID+':'+env.QBO_CLIENT_SECRET).toString('base64'),Accept:'application/json','Content-Type':revoke?'application/json':'application/x-www-form-urlencoded'},
 body:revoke?JSON.stringify(params):new URLSearchParams(params)})
 if(!r.ok){
 if(!revoke&&params.refresh_token&&r.status===400&&(await r.json()).error==='invalid_grant'){
 await redis('DEL',key);fail('Authorization expired. Connect again.',409)}
 fail('Intuit authorization failed. Check production credentials and consent.')}
 if(revoke)return
 const t=await r.json()
 if(!t.access_token||!t.refresh_token||!Number(t.expires_in))fail('Incomplete Intuit response.')
 const entry={realm,access:t.access_token,refresh:t.refresh_token,expires:Date.now()+t.expires_in*1000}
 await redis('SET',key,seal(entry))
 return entry
}
async function connection(){
 const value=await redis('GET',key)
 if(!value)return null
 const entry=open(value)
 if(!entry?.realm)fail('Cannot read saved connection. Restore APP_KEY.')
 return entry
}
async function company(disconnect){
 let c=await connection()
 if(!c)return {connected:false}
 if(disconnect){
 await token({token:c.refresh})
 await redis('DEL',key)
 return {connected:false}
 }
 const refresh=()=>token({grant_type:'refresh_token',refresh_token:c.refresh},c.realm)
 if(c.expires<Date.now()+120000)c=await refresh()
 const read=()=>request('https://quickbooks.api.intuit.com/v3/company/'+c.realm+'/companyinfo/'+c.realm,{headers:{Authorization:'Bearer '+c.access,Accept:'application/json'}})
 let r=await read()
 if(r.status===401){c=await refresh();r=await read()}
 if(!r.ok)fail('Unable to verify company access. Check Intuit permissions.')
 const name=(await r.json()).CompanyInfo?.CompanyName
 if(!name)fail('Missing company information.')
 return {connected:true,name,realm:c.realm}
}
async function report(method,params){
 const mode=env.AUTHORIZE_NET_ENVIRONMENT
 if(mode!=='sandbox'&&mode!=='production')fail('Set AUTHORIZE_NET_ENVIRONMENT to sandbox or production.',503)
 const host=mode==='sandbox'?'apitest.authorize.net':'api.authorize.net'
 const r=await request('https://'+host+'/xml/v1/request.api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({[method]:{merchantAuthentication:{name:env.AUTHORIZE_NET_API_LOGIN_ID,transactionKey:env.AUTHORIZE_NET_TRANSACTION_KEY},...params}})})
 if(!r.ok)fail('Authorize.net reporting unavailable.')
 const data=await r.json()
 if(data.messages?.resultCode!=='Ok'){
 const code=data.messages?.message?.[0]?.code
 if(code==='I00004')return {}
 fail('Authorize.net reporting failed ('+String(code||'unknown')+'). Check credentials and reporting access.')}
 return data
}
export async function review({start,end}){
 for(const d of [start,end])if(typeof d!=='string'||!/^\d{4}-\d\d-\d\d$/.test(d)||!Number.isFinite(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d)fail('Choose valid dates.',400)
 if(start>end||Date.parse(end)-Date.parse(start)>=31*86400000)fail('Select 1–31 calendar days.',400)
 need('AUTHORIZE_NET_API_LOGIN_ID','AUTHORIZE_NET_TRANSACTION_KEY')
 const {batchList=[]}=await report('getSettledBatchListRequest',{includeStatistics:false,firstSettlementDate:start+'T00:00:00Z',lastSettlementDate:end+'T23:59:59Z'})
 const rows=[],deadline=Date.now()+38000
 for(const batch of batchList){
 if(batch.settlementState!=='settledSuccessfully')continue
 let count=0
 for(let offset=1;;offset++){
 if(Date.now()>deadline||rows.length>=7000)fail('Report too large. Choose fewer days.',422)
 const {transactions=[],totalNumInResultSet}=await report('getTransactionListRequest',{batchId:String(batch.batchId),paging:{limit:1000,offset}})
 for(const t of transactions){
 const refund=t.transactionStatus==='refundSettledSuccessfully'
 if(!refund&&t.transactionStatus!=='settledSuccessfully')continue
 const amount=Number(t.settleAmount)
 if(t.settleAmount==null||!Number.isFinite(amount))fail('Invalid settlement amount.')
 rows.push([batch.settlementTimeUTC.slice(0,10),String(t.transId),[t.firstName,t.lastName].filter(Boolean).join(' ')||'—',refund?'Refund':'Payment',Math.round(Math.abs(amount)*100)*(refund?-1:1)])
 }
 count+=transactions.length
 if(totalNumInResultSet!=null?count>=Number(totalNumInResultSet):transactions.length<1000)break
 if(!transactions.length)fail('Incomplete transaction list.')
 }
 }
 rows.sort((a,b)=>b[0].localeCompare(a[0]))
 return {rows}
}
export default async function handler(req,res){
 res.setHeader('Cache-Control','private, no-store')
 const send=(data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data))}
 const redirect=reason=>{res.writeHead(303,{Location:'/?result='+reason+'#quickbooks'});res.end()}
 const get=req.method==='GET'
 try{
 need('APP_URL','APP_KEY')
 const origin=new URL(env.APP_URL)
 if(origin.origin!==env.APP_URL||(!['localhost','127.0.0.1'].includes(origin.hostname)&&origin.protocol!=='https:')||env.APP_KEY.length<32)fail('Check APP_URL and APP_KEY length.',503)
 if(req.headers.host!==origin.host)fail('Use the configured application domain.',403)
 if(!get&&(req.method!=='POST'||req.headers.origin!==origin.origin||req.headers['content-type']?.split(';')[0]!=='application/json'))fail('Invalid request.',403)
 const body=req.body||{},action=get?'callback':body.action
 const cookie=(value,seconds)=>res.setHeader('Set-Cookie','gatp='+value+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+seconds+(origin.protocol==='https:'?'; Secure':''))
 // Deployment protection must cover the production domain before enabling financial access.
 if((origin.protocol==='https:'||env.VERCEL)&&env.PROTECTED_DEPLOYMENT_CONFIRMED!=='true')
  fail('Enable Vercel Authentication for all deployments, then confirm protection in server settings.',503)
 if(action==='review')return send(await review(body))
 need('QBO_CLIENT_ID','QBO_CLIENT_SECRET')
 if(action==='connect'){
 if(await connection())fail('Disconnect the existing company first.',409)
 const state=nonce(),browser=nonce()
 await redis('SET',key+':state:'+state,browser,'EX',600)
 cookie(seal({browser}),600)
 return send({url:'https://appcenter.intuit.com/connect/oauth2?'+new URLSearchParams({client_id:env.QBO_CLIENT_ID,response_type:'code',scope:'com.intuit.quickbooks.accounting',redirect_uri:callback(),state})})
 }
 if(get){
 const q=new URL(req.url,origin).searchParams,state=q.get('state'),realm=q.get('realmId')
 const browser=open(req.headers.cookie?.match(/(?:^|; *)gatp=([^;]+)/)?.[1])?.browser
 cookie('',0)
 if(!browser||!/^[a-f0-9]{64}$/.test(state)||await redis('GETDEL',key+':state:'+state)!==browser)return redirect('expired')
 if(!q.get('code')||!/^\d+$/.test(realm))return redirect('cancelled')
 await exclusive(async()=>{
 if(await connection())fail('Already connected.')
 await token({grant_type:'authorization_code',code:q.get('code'),redirect_uri:callback()},realm)
 })
 return redirect('success')
 }
 if(['company','disconnect'].includes(action))return send(await exclusive(()=>company(action==='disconnect')))
 fail('Unknown operation.',400)
 }catch(e){
 if(get)return redirect('failed')
 send({error:e.publicMessage||'Service unavailable. Retry or check server settings.'},e.status||502)
 }
}
