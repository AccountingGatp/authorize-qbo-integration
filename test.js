import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import handler,{review} from './api/app.js'
const origin='http://127.0.0.1:3000'
const secret=()=>randomBytes(32).toString('hex')
Object.assign(process.env,{APP_URL:origin,APP_PASSWORD:secret(),APP_KEY:secret()})
delete process.env.AUTHORIZE_LOGIN_ID
delete process.env.QBO_CLIENT_ID
function invoke(body,cookie='',source=origin){
 return new Promise(resolve=>handler({method:'POST',body,headers:{'content-type':'application/json',origin:source,host:'127.0.0.1:3000',cookie}},
 {setHeader(k,v){if(k==='Set-Cookie')this.cookie=v.split(';')[0]},writeHead(status){this.status=status},end(){resolve(this)}}))
}
test('reject invalid dates before provider calls',async()=>{
 await assert.rejects(review({start:'2026-02-30',end:'2026-03-01'}),{status:400})
 await assert.rejects(review({start:'2026-01-01',end:'2026-02-01'}),{status:400})
})
test('protect financial endpoints and reject cross-origin requests',async()=>{
 for(const action of ['review','connect','company','disconnect'])assert.equal((await invoke({action})).status,401)
 assert.equal((await invoke({action:'login'},'','https://example.org')).status,403)
})
test('session integrity and missing configuration',async()=>{
 const {cookie}=await invoke({action:'login',password:process.env.APP_PASSWORD})
 assert.equal((await invoke({action:'session'},cookie)).status,200)
 assert.equal((await invoke({action:'session'},cookie+'xx')).status,401)
 assert.equal((await invoke({action:'company'},cookie)).status,503)
 assert.equal((await invoke({action:'review',start:'2026-01-01',end:'2026-01-31'},cookie)).status,503)
})
