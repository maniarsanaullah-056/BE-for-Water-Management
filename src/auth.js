import {createHash, randomBytes, scrypt, timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {rateLimit} from 'express-rate-limit';
import {z} from 'zod';
const derive = promisify(scrypt);
const params = {N:65536,r:8,p:2,maxmem:96*1024*1024};
const sha = value => createHash('sha256').update(value).digest('hex');
const same = (a,b) => timingSafeEqual(Buffer.from(sha(a)),Buffer.from(sha(b)));
async function hash(password, salt = randomBytes(24).toString('hex')) {
  const key = await derive(password,salt,64,params);
  return salt+':'+key.toString('hex');
}
const email=z.string().trim().toLowerCase().max(254).email();
const password=z.string().min(1).max(128);
const login = z.object({email,password});
const signup=login.extend({password:password.min(12),setupKey:z.string().max(512)});
const cookie='water_session';
export function registerAuth(app,db,config){
  const cookieOptions={httpOnly:true,secure:config.production,sameSite:'lax',path:'/api'};
  const limit=rateLimit({windowMs:15*60*1000,limit:12,standardHeaders:'draft-7',legacyHeaders:false,message:{message:'Too many attempts. Try again in 15 minutes.'}});
  const setSession=async(res)=>{
    const token=randomBytes(32).toString('base64url');
    await db.query('DELETE FROM water_app.sessions WHERE expires_at <= now()');
    await db.query("INSERT INTO water_app.sessions(token_hash,expires_at) VALUES($1,now()+interval '12 hours')",[sha(token)]);
    res.cookie(cookie,token,{...cookieOptions,maxAge:43200000});
  };
  const sessionHash=req=> /^[\w-]{43}$/.test(req.cookies[cookie]??'') ? sha(req.cookies[cookie]) : null;
  const requireAdmin=async (req,res,next)=>{
    const {rows}=await db.query('SELECT a.email FROM water_app.sessions s JOIN water_app.admin a ON a.singleton=s.admin_id WHERE s.token_hash=$1 AND s.expires_at>now()',[sessionHash(req)]);
    if(!rows.length) return res.status(401).json({message:'Admin sign-in required.'});
    req.admin=rows[0]; next();
  };
  app.get('/api/auth/status',async(req,res)=>{
    const {rows}=await db.query('SELECT EXISTS(SELECT 1 FROM water_app.admin) AS initialized');
    res.json({setupAvailable:Boolean(config.setupKey)&&!rows[0].initialized});
  });
  app.post('/api/auth/signup',limit,async(req,res)=>{
    const body=signup.parse(req.body);
    if(!config.setupKey || !same(body.setupKey,config.setupKey)) return res.status(403).json({message:'Admin setup is not authorized.'});
    const found=await db.query('SELECT 1 FROM water_app.admin WHERE singleton');
    if(found.rows.length) return res.status(409).json({message:'Admin already created. Sign in instead.'});
    const pHash=await hash(body.password);
    const {rows}=await db.query('INSERT INTO water_app.admin(email,password_hash) VALUES($1,$2) ON CONFLICT(singleton) DO NOTHING RETURNING email',[body.email,pHash]);
    if(!rows.length) return res.status(409).json({message:'Admin already created. Sign in instead.'});
    await setSession(res);
    res.status(201).json({admin:rows[0]});
  });
  app.post('/api/auth/signin',limit,async(req,res)=>{
    const body=login.parse(req.body);
    const {rows}=await db.query('SELECT email,password_hash FROM water_app.admin WHERE email=$1',[body.email]);
    const stored=rows[0]?.password_hash ?? '0'.repeat(48)+':'+'0'.repeat(128);
    if(!(same(await hash(body.password,stored.split(':')[0]),stored)&&rows.length)) return res.status(401).json({message:'Invalid email or password.'});
    await setSession(res);
    res.json({admin:{email:rows[0].email}});
  });
  app.get('/api/auth/me',requireAdmin,(req,res)=>res.json({admin:req.admin}));
  app.post('/api/auth/signout',async(req,res)=>{
    await db.query('DELETE FROM water_app.sessions WHERE token_hash=$1',[sessionHash(req)]);
    res.clearCookie(cookie,cookieOptions).status(204).end();
  });
  return requireAdmin;
}

