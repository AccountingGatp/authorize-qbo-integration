import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import handler,{review} from './api/app.js'
const origin='http://127.0.0.1:3000'
const secret=()=>randomBytes(32).toString('hex')
delete process.env.VERCEL
delete process.env.PROTECTED_DEPLOYMENT_CONFIRMED
Object.assign(process.env,{APP_URL:origin,APP_KEY:secret()})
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
