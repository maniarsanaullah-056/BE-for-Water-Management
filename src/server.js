import {database} from './db.js';
import {createApp} from './app.js';
const setupKey=process.env.ADMIN_SETUP_KEY || '';
if(setupKey && setupKey.length < 32) throw new Error('ADMIN_SETUP_KEY must be at least 32 characters.');
const production=process.env.NODE_ENV==='production';
const origin=new URL(process.env.FRONTEND_ORIGIN || 'http://127.0.0.1:4173');
if(production && origin.protocol!=='https:') throw new Error('Production FRONTEND_ORIGIN must use HTTPS.');
const db=database();
db.on('error',e=>console.error('Database pool error:',e.code??e.name));

const port=Number(process.env.PORT||5001);
const host=process.env.HOST||'127.0.0.1';
const loopbackHosts=new Set(['localhost','127.0.0.1','[::1]','::1']);
const allowLoopbackOrigins=!production && loopbackHosts.has(host) && origin.protocol==='http:' && loopbackHosts.has(origin.hostname);
const app=createApp(db,{setupKey,origin:origin.origin,production,allowLoopbackOrigins});
const http=app.listen(port,host,()=>console.log('Water API listening on '+host+':'+port));
for(const event of ['SIGINT','SIGTERM'])process.once(event,()=>http.close(()=>db.end()));

