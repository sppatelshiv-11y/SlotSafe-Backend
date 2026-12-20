const {createHmac}=require('crypto');
const {capabilities,sendEmail,twilio,razorpay}=require('../src/services/providers');
const {digest,hexEqual}=require('../src/services/contact-verification');
const {signatureValid,matchingPayment}=require('../src/services/test-payments');
const ok=body=>({ok:true,json:async()=>body});
const cfg={jwtSecret:'a-test-secret-with-enough-bytes',integrations:{resendKey:'mock-email-secret',emailFrom:'SlotSafe <demo@example.test>',twilioKey:'mock-key',twilioSecret:'mock-secret',twilioService:'VA'+'a'.repeat(32),razorpayKey:'rzp_test_abc',razorpaySecret:'mock-payment-secret'}};
test('integrations unavailable by default; live payment keys are refused',async()=>{
  expect(capabilities({})).toEqual({email:false,sms:false,payment:false,requireWorkerVerification:false});
  const f=jest.fn(), live={integrations:{razorpayKey:'rzp_live_abc',razorpaySecret:'secret'}};
  await expect(razorpay(live,'orders','POST',{},f)).rejects.toMatchObject({code:'PAYMENT_DISABLED'});expect(f).not.toHaveBeenCalled();
});
test('email request uses bearer and idempotency key',async()=>{
  const f=jest.fn().mockResolvedValue(ok({id:'example'}));
  await sendEmail(cfg,'demo@example.test','Verification','Test message','otp-example',f);
  expect(f.mock.calls[0][0]).toBe('https://api.resend.com/emails');
  expect(f.mock.calls[0][1].headers['Idempotency-Key']).toBe('otp-example');
  expect(JSON.parse(f.mock.calls[0][1].body).to).toEqual(['demo@example.test']);
});
test('SMS verification starts with E.164 and binds check to provider SID',async()=>{
  const f=jest.fn().mockResolvedValue(ok({status:'pending'}));
  await twilio(cfg,'Verifications',{To:'+919876543210',Channel:'sms'},f);
  await twilio(cfg,'VerificationCheck',{VerificationSid:'VE'+'b'.repeat(32),Code:'123456'},f);
  expect(f.mock.calls[1][0]).toMatch(/\/VerificationCheck$/);expect(f.mock.calls[1][1].body.get('VerificationSid')).toBe('VE'+'b'.repeat(32));
});
test('provider errors sanitized, no provider response or key disclosed',async()=>{
  const f=jest.fn().mockResolvedValue({ok:false,status:401,json:async()=>({secret:'mock-secret'})});
  await expect(sendEmail(cfg,'demo@example.test','OTP','Code','otp-example',f)).rejects.toMatchObject({code:'PROVIDER_REJECTED',message:'External provider rejected the request.'});
});
test('OTP digest uses nonce and secret and compares fixed-size hex',()=>{
  const h=digest(cfg.jwtSecret,'nonce','123456');
  expect(hexEqual(h,digest(cfg.jwtSecret,'nonce','123456'))).toBe(true);
  expect(hexEqual(h,digest(cfg.jwtSecret,'other','123456'))).toBe(false);
  expect(hexEqual(h,'short')).toBe(false);
});
test('checkout callback bound to server order and payment; rejects invalid signature',()=>{
  const secret=cfg.integrations.razorpaySecret,sig=createHmac('sha256',secret).update('order_abc|pay_xyz').digest('hex');
  expect(signatureValid(secret,'order_abc','pay_xyz',sig)).toBe(true);
  expect(signatureValid(secret,'order_other','pay_xyz',sig)).toBe(false);
  expect(signatureValid(secret,'order_abc','pay_other',sig)).toBe(false);
});
test('captured payment must exactly match server order, currency and immutable amount',()=>{
  const row={orderId:'order_abc',amount:49900};const p={id:'pay_xyz',order_id:'order_abc',amount:49900,currency:'INR',status:'captured',captured:true,amount_refunded:0};
  expect(matchingPayment(p,row)).toBe(true);
  for(const bad of [{amount:1},{currency:'USD'},{order_id:'order_other'},{status:'authorized'},{captured:false},{amount_refunded:1}])expect(matchingPayment({...p,...bad},row)).toBe(false);
});
