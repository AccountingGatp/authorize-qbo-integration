import http from 'node:http'
import {readFileSync} from 'node:fs'
import handler from './api/app.js'
http.createServer(async(req,res)=>{
 const path=req.url.split('?')[0]
 if(path==='/api/app'){
 let data=''
 for await(const chunk of req){data+=chunk;if(data.length>8192)return res.writeHead(413).end()}
 try{req.body=JSON.parse(data||'{}')}catch{return res.writeHead(400).end()}
 return handler(req,res)
 }
 const type=new Map([['/','text/html'],['/theme.css','text/css'],['/app.js','text/javascript'],['/fflate.js','text/javascript'],['/export.js','text/javascript']]).get(path)
 if(!type)return res.writeHead(404).end()
 res.setHeader('Content-Type',type+'; charset=utf-8')
 res.end(readFileSync('public'+(path==='/'?'/index.html':path)))
}).listen(3000,'127.0.0.1')
