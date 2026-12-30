import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import handler,{review,diagnose,details} from './api/app.js'
const origin='http://127.0.0.1:3000'
const secret=()=>randomBytes(32).toString('hex')
delete process.env.VERCEL
delete process.env.PROTECTED_DEPLOYMENT_CONFIRMED
Object.assign(process.env,{APP_URL:origin+'/',APP_KEY:secret()})
delete process.env.AUTHORIZE_NET_API_LOGIN_ID
delete process.env.QBO_CLIENT_ID
function invoke(body,cookie='',source=origin){
 return new Promise(resolve=>handler({method:'POST',body,headers:{'content-type':'application/json',origin:source,host:'127.0.0.1:3000',cookie}},
 {setHeader(k,v){if(k==='Set-Cookie')this.cookie=v.split(';')[0]},writeHead(status){this.status=status},end(){resolve(this)}}))
}
test('reject invalid dates before provider calls',async()=>{
 await assert.rejects(review({start:'2026-02-30',end:'2026-03-01'}),{status:400})
 await assert.rejects(review({start:'2026-01-01',end:'2026-02-01'}),{status:400})
})
test('require deployment protection confirmation on Vercel',async()=>{
 process.env.VERCEL='1'
 try{
  for(const action of ['review','connect','company','disconnect'])assert.equal((await invoke({action})).status,503)
 }finally{delete process.env.VERCEL}
})
test('reject cross-origin requests and accept local reports without login',async()=>{
 assert.equal((await invoke({action:'review'},'','https://example.org')).status,403)
 assert.equal((await invoke({action:'review'})).status,400)
 assert.equal((await invoke({action:'review',start:'2026-01-01',end:'2026-01-31'})).status,503)
})
test('route reports only to the explicitly selected Authorize.net gateway',async t=>{
 const dates={start:'2026-01-01',end:'2026-01-01'}
 const env=process.env
 env.AUTHORIZE_NET_API_LOGIN_ID=secret()
 env.AUTHORIZE_NET_TRANSACTION_KEY=secret()
 const calls=t.mock.method(globalThis,'fetch',async()=>Response.json({messages:{resultCode:'Ok'}}))
 for(const mode of ['', 'invalid']){
  env.AUTHORIZE_NET_ENVIRONMENT=mode
  await assert.rejects(review(dates),{status:503})
 }
 assert.equal(calls.mock.callCount(),0)
 for(const [mode,host] of [['sandbox','apitest.authorize.net'],['production','api.authorize.net']]){
  env.AUTHORIZE_NET_ENVIRONMENT=mode
  await review(dates)
  assert.equal(calls.mock.calls.at(-1).arguments[0],'https://'+host+'/xml/v1/request.api')
 }
})
test('QuickBooks consent, refresh and revocation use only the initiating browser cookie',async t=>{
 Object.assign(process.env,{QBO_CLIENT_ID:secret(),QBO_CLIENT_SECRET:secret()})
 const access=secret(),refresh=secret()
 let grants=0
 t.mock.method(globalThis,'fetch',async url=>{
  if(url==='https://developer.api.intuit.com/v2/oauth2/tokens/revoke')return new Response()
  if(url==='https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer')return Response.json({access_token:access,refresh_token:refresh,expires_in:++grants===1?60:3600})
  assert.equal(url,'https://quickbooks.api.intuit.com/v3/company/1/companyinfo/1')
  return Response.json({CompanyInfo:{CompanyName:'Test'}})
 })
 async function run(action,cookie='',url=''){
  const res={setHeader(k,v){if(k==='Set-Cookie')this.cookie=v.split(';')[0]},writeHead(status,h){this.location=h.Location},end(data){if(data)this.data=JSON.parse(data)}}
  await handler({url,method:url?'GET':'POST',body:{action},headers:{cookie,origin,host:'127.0.0.1:3000','content-type':'application/json'}},res)
  return res
 }
 const start=await run('connect')
 assert.equal(new URL(start.data.url).searchParams.get('redirect_uri'),origin+'/api/app')
 const callback='/api/app?realmId=1&code=test&state='+new URL(start.data.url).searchParams.get('state')
 assert.match((await run('', '',callback)).location,/expired/)
 const linked=await run('',start.cookie,callback)
 assert.match(linked.location,/success/)
 assert.ok(!linked.cookie.includes(refresh))
 assert.equal((await run('company')).data.connected,false)
 const verified=await run('company',linked.cookie)
 assert.equal(verified.data.connected,true)
 assert.equal(grants,2)
 assert.equal((await run('disconnect',verified.cookie)).cookie,'gatp_qbo=')
})
function gatewayMock(t,respond){
 Object.assign(process.env,{AUTHORIZE_NET_ENVIRONMENT:'sandbox',AUTHORIZE_NET_API_LOGIN_ID:secret(),AUTHORIZE_NET_TRANSACTION_KEY:secret()})
 return t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.equal(new URL(url).hostname,'apitest.authorize.net')
  const [[method,body]]=Object.entries(JSON.parse(options.body))
  return Response.json({messages:{resultCode:'Ok'},...respond(method,body)})
 })
}
test('E00007 stops before reporting and never exposes credentials',async t=>{
 const mock=gatewayMock(t,method=>{
  assert.equal(method,'authenticateTestRequest')
  return {messages:{resultCode:'Error',message:[{code:'E00007'}]}}
 })
 const result=await diagnose()
 assert.match(result.error,/E00007/)
 assert.ok(!result.error.includes(process.env.AUTHORIZE_NET_TRANSACTION_KEY))
 assert.equal(result.reporting,'Not tested')
 assert.equal(mock.mock.callCount(),1)
})
test('authentication and reporting failures are independent',async t=>{
 gatewayMock(t,method=>method==='authenticateTestRequest'?{}:{messages:{resultCode:'Error',message:[{code:'E00011'}]}})
 const result=await diagnose()
 assert.equal(result.authentication,'Verified')
 assert.equal(result.reporting,'Failed')
})
const range={start:'2026-01-02',end:'2026-01-02'}
test('unsettled pages filter submission date and preserve status',async t=>{
 gatewayMock(t,(method,{paging})=>{
  assert.equal(method,'getUnsettledTransactionListRequest')
  return {totalNumInResultSet:2,transactions:[{transId:String(paging.offset),submitTimeUTC:'2026-01-0'+paging.offset+'T00:00:00Z',transactionStatus:'capturedPendingSettlement',settleAmount:'10.25'}]}
 })
 const {rows}=await review({...range,scope:'unsettled'})
 assert.deepEqual(rows.map(r=>[r.id,r.status,r.cents]),[['2','capturedPendingSettlement',1025]])
})
test('settled refunds reduce net and detail responses omit sensitive payment fields',async t=>{
 gatewayMock(t,method=>{
  if(method==='getSettledBatchListRequest')return {batchList:[{batchId:'1',settlementTimeUTC:range.start,settlementState:'settledSuccessfully'}]}
  if(method==='getTransactionListRequest')return {transactions:[{transId:'12',transactionStatus:'refundSettledSuccessfully',settleAmount:1.25}]}
  assert.equal(method,'getTransactionDetailsRequest')
  return {transaction:{transId:'12',payment:{creditCard:{cardNumber:'excluded',cardType:'Visa'}},lineItems:[{itemId:'SKU'}]}}
 })
 assert.equal((await review(range)).rows[0].cents,-125)
 const info=JSON.stringify(await details('12'))
 assert.match(info,/SKU/)
 assert.doesNotMatch(info,/excluded/)
 await assert.rejects(details('invalid'),{status:400})
})

