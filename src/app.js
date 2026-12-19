import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookies from 'cookie-parser';
import {ZodError} from 'zod';
import {registerAuth} from './auth.js';
import {atomic} from './store.js';
import {invoke, methods, report, expose} from './commands.js';
export function createApp(db,config){
 const app=express();
 app.disable('x-powered-by');
 app.use(helmet());
 const localOrigins=!config.production && config.allowLoopbackOrigins === true;
 const isAllowedOrigin=(origin)=>origin===config.origin ||
   (localOrigins &&
   /^http:\/\/(?:localhost|127\.0\.0\.1)(?::[1-9][0-9]{0,4})?$/.test(origin) &&
   Number(origin.split(':')[2] || 80) <= 65535);
 app.use(cors({origin:localOrigins?(origin,done)=>done(null,Boolean(origin)&&isAllowedOrigin(origin)):config.origin,credentials:true}));
 app.use((req,res,next)=>{
   res.set('Cache-Control','no-store');
   if(!['GET','HEAD','OPTIONS'].includes(req.method)){
     const origin=req.get('origin');
     if((origin && !isAllowedOrigin(origin)) || req.get('sec-fetch-site')==='cross-site') return res.status(403).json({message:'Origin not allowed.'});
     if(!req.is('application/json')) return res.status(415).json({message:'Use application/json.'});
   }
   next();
 });
 app.use(express.json({limit:'100kb'}),cookies());
 app.get('/api/health',async(req,res)=>{
   const result=await db.query('SELECT 1 FROM water_app.state WHERE singleton');
   res.status(result.rows.length?200:503).json({status:result.rows.length?'ok':'not ready'});
 });
 const requireAdmin=registerAuth(app,db,config);
 app.get('/api/bootstrap',requireAdmin,async(req,res)=>res.json(await atomic(db,false,expose)));
 app.get('/api/reports/summary',requireAdmin,async(req,res)=>res.json(await atomic(db,false,s=>report(s,req.query))));
 app.post('/api/actions/:name',requireAdmin,async(req,res)=>{
   if(!Object.hasOwn(methods,req.params.name)) return res.status(404).json({message:'Unknown operation.'});
   res.json(await atomic(db,true,s=>invoke(s,req.params.name,req.body)));
 });
 app.use((req,res)=>res.status(404).json({message:'Not found.'}));
 app.use((err,req,res,next)=>{
   if(res.headersSent) return next(err);
   if(err instanceof ZodError) return res.status(400).json({message:'Invalid input.',fields:err.issues.map(x=>({path:x.path.join('.'),message:x.message}))});
   if(err.status>=400&&err.status<500) return res.status(err.status).json({message:err.type==='entity.too.large'?'Request is too large.':err.type==='entity.parse.failed'?'Invalid JSON.':err.message});
   console.error('Water API request failed:',err.code??err.name);
   res.status(503).json({message:'Backend unavailable. Check database connection and migrations.'});
 });
 return app;
}

