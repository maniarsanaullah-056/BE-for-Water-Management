import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {createApp} from '../src/app.js';
import {waterBusinessDay} from '../src/rules/waterAccounting.js';

test('frontend API contract: CRUD, notifications, delivery stock and channel totals',async()=>{
 const db=new PGlite();
 const fakePool={query:(...args)=>db.query(...args),connect:async()=>({query:(...args)=>db.query(...args),release(){}})};
 const sql=new URL('../sql/',import.meta.url);
 for(const name of (await readdir(sql)).filter(x=>x.endsWith('.sql')).sort()){
   await db.exec(await readFile(new URL(name,sql),'utf8'));
 }
 const setupKey='test-stack-key-only-not-a-real-secret';
 const origin='http://127.0.0.1:4173';
 const server=createApp(fakePool,{origin,setupKey,production:false}).listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 const base='http://127.0.0.1:'+server.address().port+'/api';
 let cookie='';
 async function req(path,data,expected=200){
   const response=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{origin,cookie,...(data===undefined?{}:{'content-type':'application/json'})},body:data===undefined?undefined:JSON.stringify(data)});
   assert.equal(response.status,expected,path);
   assert.equal(response.headers.get('access-control-allow-origin'),origin);
   const set=response.headers.get('set-cookie');if(set)cookie=set.split(';')[0];
   return expected===204?null:response.json();
 }
 const act=async(name,body,expected)=> (await req('/actions/'+name,body,expected))?.result;
 const today=waterBusinessDay();
 try{
  await req('/auth/signup',{email:'frontend-qa@example.test',password:'only-for-the-test-123',setupKey},201);
  const c=await act('addCustomer',{name:'QA Customer',phone:'03000000000',address:'Sample',area:'Sample',registrationDate:today});
  await act('updateCustomer',{id:c.id,data:{notes:'Updated'}});
  const r=await act('addRider',{name:'QA Rider',phone:'03000000000',joiningDate:today});
  await act('updateRider',{id:r.id,data:{address:'Updated'}});
  await act('recordStockMovement',{canSize:'12L',quantity:4,type:'Stock Added'});
  const {delivery:d}=await act('addDelivery',{customerId:c.id,riderId:r.id,date:today+'T11:00',qty12:1,status:'Assigned'});
  await act('updateDelivery',{id:d.id,data:{qty12:2}});
  await act('updateDeliveryStatus',{id:d.id,status:'Cancelled'});
  await act('deleteDelivery',{id:d.id});
  const {delivery:done}=await act('addDelivery',{customerId:c.id,riderId:r.id,date:today,qty12:1,status:'Delivered'});
  assert.equal(done.totalAmount,220);
  const p=await act('addPayment',{customerId:c.id,riderId:r.id,receivedByRiderId:r.id,receivedBy:'Rider',date:today,method:'Online Transfer',amount:100,reference:'1000'});
  await act('updatePayment',{id:p.id,data:{amount:110}});
  const expense=await act('addExpense',{title:'Test cost',category:'Fuel',date:today,paymentMethod:'Cash',amount:12});
  await act('updateExpense',{id:expense.id,data:{amount:20}});
  await act('updateSettings',{companyName:'QA Water',notifications:{dailySummary:false}});
  await act('markAllNotificationsRead',{});
  const state=await req('/bootstrap');
  assert.equal(state.customers[0].notes,'Updated');
  assert.equal(state.riders[0].address,'Updated');
  assert.equal(state.payments[0].reference,'1000');
  assert.equal(state.inventory.find(i=>i.size==='12L').fullAvailable,3);
  assert.equal(state.settings.companyName,'QA Water');
  assert.ok(state.notifications.every(n=>n.read));
  const summary=await req('/reports/summary?start='+today+'&end='+today);
  assert.equal(summary.revenue,220);
  assert.equal(summary.expenses,20);
  assert.equal(summary.netProfit,200);
  assert.equal(summary.paymentChannels.channels.find(c=>c.key==='online').collected,110);
  await act('deleteExpense',{id:expense.id});
  await act('deletePayment',{id:p.id});
  const next=await act('addPayment',{customerId:c.id,date:today,method:'Cash',receivedBy:'Admin',amount:10,reference:'1000'});
  assert.notEqual(next.reference,'1000');
  await act('deleteCustomer',{id:c.id},409);
  await req('/auth/signout',{},204);
  await req('/bootstrap',undefined,401);
 }finally{await new Promise(resolve=>server.close(resolve));await db.close();}
});
