import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {createApp} from '../src/app.js';
import {waterBusinessDay} from '../src/rules/waterAccounting.js';
test('admin, deliveries, stock, credits, refunds and pickup persist in PostgreSQL',async()=>{
 const db=new PGlite();
 const pool={query:(...a)=>db.query(...a),connect:async()=>({query:(...a)=>db.query(...a),release(){}})};
 const migrations=new URL('../sql/',import.meta.url);
 for(const file of (await readdir(migrations)).filter(name=>name.endsWith('.sql')).sort()){
   await db.exec(await readFile(new URL(file,migrations),'utf8'));
 }
 const app=createApp(pool,{origin:'http://127.0.0.1:4173',setupKey:'test-key-xxxxxxxxxxxxxxxxxxxxxxxx',production:false});
 const server=app.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 let cookie='';
 const req=async(path,expected,payload,extra={})=>{
   const res=await fetch('http://127.0.0.1:'+server.address().port+'/api'+path,{method:payload===undefined?'GET':'POST',headers:{...(cookie?{cookie}:{}),...(payload===undefined?{}:{'content-type':'application/json'}),...extra},body:payload===undefined?undefined:JSON.stringify(payload)});
   const parsed=res.status===204?null:await res.json();
   assert.equal(res.status,expected,path+': '+JSON.stringify(parsed));
   if(res.headers.get('set-cookie')&&res.status!==204){assert.match(res.headers.get('set-cookie'),/HttpOnly/i);cookie=res.headers.get('set-cookie').split(';')[0];}
   return parsed;
 };
 const action=(name,body,code=200)=>req('/actions/'+name,code,body);
 try{
   const today=waterBusinessDay();
   const creds={email:'admin@example.test',password:'a-long-test-password'};
   await req('/health',200);
   await req('/bootstrap',401);
   await req('/auth/status',200).then(r=>assert.equal(r.setupAvailable,true));
   await req('/auth/signup',403,{...creds,setupKey:'incorrect'});
   await req('/auth/signup',201,{...creds,setupKey:'test-key-xxxxxxxxxxxxxxxxxxxxxxxx'});
   await req('/auth/signup',409,{...creds,email:'second@example.test',setupKey:'test-key-xxxxxxxxxxxxxxxxxxxxxxxx'});
   await req('/auth/me',200);
   const hash=(await db.query('SELECT password_hash FROM water_app.admin')).rows[0].password_hash;
   assert.match(hash,/^[a-f0-9]{48}:[a-f0-9]{128}$/);
   const c=(await action('addCustomer',{name:'Test Customer',phone:'03000000000',address:'Test address',area:'Test Area',registrationDate:today})).result;
   const r=(await action('addRider',{name:'Test Rider',phone:'03000000000',joiningDate:today})).result;
   await action('recordStockMovement',{canSize:'19L',type:'Stock Added',quantity:3});
   await action('addDelivery',{customerId:c.id,riderId:r.id,date:today,status:'Assigned',qty19:4},409);
   await action('addDelivery',{customerId:c.id,riderId:r.id,date:'2099-01-01',status:'Delivered',qty19:1},409);
   const d=(await action('addDelivery',{customerId:c.id,riderId:r.id,date:today,status:'Assigned',qty19:1})).result.delivery;
   await action('updateDeliveryStatus',{id:d.id,status:'Delivered'});
   await assert.rejects(db.query("UPDATE water_app.deliveries SET data=jsonb_set(data,'{status}','\"Pending\"') WHERE id=$1",[d.id]), /Completed deliveries are locked/);
   await assert.rejects(db.query('DELETE FROM water_app.deliveries WHERE id=$1',[d.id]), /Completed delivery history cannot be deleted/);
   const future=(await action('addDelivery',{customerId:c.id,riderId:r.id,date:'2099-01-01',status:'Pending',qty19:1})).result.delivery;
   await assert.rejects(db.query("UPDATE water_app.deliveries SET data=jsonb_set(data,'{status}','\"Delivered\"') WHERE id=$1",[future.id]), /A future delivery cannot be completed/);
   await action('updateDeliveryStatus',{id:d.id,status:'Pending'},409);
   await action('deleteRider',{id:r.id},409);
   const form={customerId:c.id,amount:850,date:today,method:'Cash',receivedBy:'Admin'};
   await action('addPayment',{...form,receivedBy:'Rider'},400);
   await action('addPayment',form).then(x=>assert.match(x.result.reference,/^[0-9]{4}$/));
   const next=(await action('addDelivery',{customerId:c.id,riderId:r.id,date:today,status:'Delivered',qty19:1})).result.delivery;
   assert.equal(next.creditApplied,350);
   await action('recordRefund',{customerId:c.id,method:'Bank Transfer',amount:151},409);
   await action('recordRefund',{customerId:c.id,method:'Bank Transfer',amount:150});
   const at=new Date().toISOString();
   const walk=(await action('recordPickup',{customerId:'__new__',newCustomerName:'Walk In',qty19:1,arrivedAt:at,handedOverAt:at,receivedAmount:350,method:'Online Transfer',directCost:10,costMethod:'Cash'})).result.delivery;
   await action('voidPickup',{id:walk.id,reason:'Test correction',paymentReturned:false},409);
   await action('voidPickup',{id:walk.id,reason:'Test correction',paymentReturned:true});
   const state=await req('/bootstrap',200);
   assert.equal(state.inventory.find(i=>i.size==='19L').fullAvailable,1);
   assert.equal(state.deliveries.find(x=>x.id===walk.id).status,'Cancelled');
   assert.equal(state.payments.length,4);
   assert.equal((await req('/reports/summary?start='+today+'&end='+today,200)).revenue,700);
   await req('/actions/markAllNotificationsRead',403,{}, {origin:'https://other.example'});
   await req('/auth/signout',204,{});
   await req('/bootstrap',401);
   await req('/auth/signin',401,{...creds,password:'incorrect'});
   await req('/auth/signin',200,creds);
   await req('/bootstrap',200);
 }finally{ await new Promise(resolve=>server.close(resolve)); await db.close(); }
});

