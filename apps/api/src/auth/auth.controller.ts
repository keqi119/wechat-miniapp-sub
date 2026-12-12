import { Body, Controller, Get, Inject, Post, Req, Res } from '@nestjs/common';
import { z } from 'zod';
import { Db } from '../common/db';
import { IdentityGateway } from '../common/gateways';
import { ensure } from '../common/errors';
import { mobile, audit } from '../common/data';
import { passwordHash, passwordMatches, token, tokenHash, bindWechatIdentity } from './auth.service';
import {miniappRegistry,resolveMiniappAppId} from '../integrations/miniapp-config';
import { acceptConsents, consentInput } from './consents';
import { permissions } from './access';
import {getPartnerCapabilities} from '../partners/capabilities';
import {partnerNavigationPermissions} from './partner-route-access';
import {staffPassword} from './password-policy';
@Controller()
export class AuthController {
  private failures = new Map<string, { count: number; until: number }>();
  constructor(@Inject(Db) private db: Db, @Inject(IdentityGateway) private identity: IdentityGateway) {}
  private user(user: any) { return { id: user.id, name: user.name, username: user.username, role: user.role, staffPersonId:user.staffPersonId||null,partnerCapabilities:getPartnerCapabilities(user),permissions:[...permissions(user.role).filter(value=>!['partners','partner-revenue-rules','partner-settlements'].includes(value.split('.')[0])),...partnerNavigationPermissions(user)] }; }
  @Post('admin/auth/login') async adminLogin(@Body() body: any, @Req() request: any, @Res({ passthrough: true }) response: any) {
    const input = z.object({ username: z.string().min(1).max(100), password: z.string().min(1).max(256) }).parse(body);
    const throttleKey = `${request.ip}:${input.username}`; const attempts = this.failures.get(throttleKey);
    ensure(!attempts || attempts.until < Date.now() || attempts.count < 10, 429, 'RATE_LIMITED', '登录尝试过多，请稍后再试');
    const user = await this.db.adminUser.findUnique({ where: { username: input.username } });
    if (!user || !user.active || !passwordMatches(input.password, user.passwordHash)) { this.failures.set(throttleKey, { count: (attempts?.count || 0) + 1, until: Date.now() + 15 * 60_000 }); ensure(false, 401, 'INVALID_CREDENTIALS', '账号或密码无效'); }
    this.failures.delete(throttleKey);
    const raw = token(); const csrfToken = token(); const expiresAt = new Date(Date.now() + 8 * 3600_000);
    await this.db.serial(async tx => {
      const current = await tx.adminUser.findUnique({ where: { id: user.id } });
      ensure(current?.active && current.authVersion === user.authVersion && current.passwordHash === user.passwordHash, 401, 'INVALID_CREDENTIALS', '账号状态已变化，请重新登录');
      await tx.adminSession.create({ data: { id: tokenHash(raw), adminId: current.id, authVersion: current.authVersion, csrfToken, expiresAt } });
      await audit(tx, current.id, 'LOGIN', 'users', current.id);
    });
    response.cookie('admin_session', raw, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/api/admin', expires: expiresAt });
    return { user: this.user(user), csrfToken };
  }
  @Get('admin/auth/me') adminMe(@Req() request: any) { return { user: this.user(request.admin), csrfToken: request.session.csrfToken }; }
  @Post('admin/auth/password') async changePassword(@Body()body:any,@Req()request:any,@Res({passthrough:true})response:any) {
    const input=z.object({currentPassword:z.string().min(1).max(256),newPassword:staffPassword}).strict().parse(body);
    ensure(input.currentPassword!==input.newPassword,400,'PASSWORD_UNCHANGED','新密码不能与原密码相同');
    await this.db.serial(async tx=>{
      const user=await tx.adminUser.findUnique({where:{id:request.admin.id}});
      ensure(user?.active&&user.authVersion===request.admin.authVersion&&passwordMatches(input.currentPassword,user.passwordHash),403,'PASSWORD_INVALID','当前密码无效');
      await tx.adminUser.update({where:{id:user.id},data:{passwordHash:passwordHash(input.newPassword),revision:{increment:1},authVersion:{increment:1}}});
      await tx.adminSession.deleteMany({where:{adminId:user.id}});await audit(tx,user.id,'PASSWORD_CHANGED','users',user.id);
    });
    response.clearCookie('admin_session',{path:'/api/admin'});return{success:true,loginRequired:true};
  }
  @Post('admin/auth/logout') async adminLogout(@Req() request: any, @Res({ passthrough: true }) response: any) { await this.db.adminSession.deleteMany({ where: { id: request.session.id } }); response.clearCookie('admin_session', { path: '/api/admin' }); return { success: true }; }
  private async login(identity: { mobile: string; openId?: string }, consents: {documentId:string;version:number}[],appId:string) {
    mobile.parse(identity.mobile);
    return this.db.serial(async tx => {
      const customer = await tx.customer.upsert({ where: { mobile: identity.mobile }, update: {}, create: {mobile:identity.mobile} });
      const legacyAppId=miniappRegistry().legacyAppId;
      if(identity.openId)await bindWechatIdentity(tx,customer,appId,identity.openId,legacyAppId);
      const bound=identity.openId || (appId?await tx.wechatIdentity.findUnique({where:{customerId_appId:{customerId:customer.id,appId}}}):null)?.openId || (appId===legacyAppId?customer.openId:null);
      await acceptConsents(tx, customer.id, consents, ['terms','privacy'], 'LOGIN');
      const raw = token(); const expiresAt = new Date(Date.now() + 30 * 86400_000);
      await tx.customerSession.create({ data: { id: tokenHash(raw), customerId: customer.id, appId:appId||null, expiresAt } });
      return { token: raw, expiresAt, customer: { id: customer.id, mobile: customer.mobile, name: customer.name, drivingYears: customer.drivingYears, wechatBound: !!bound } };
    });
  }
  @Post('customer/auth/wechat') async wechat(@Body() body: any,@Req()request?:any) { const appId=resolveMiniappAppId(request,body?.appId);const input = z.object({ loginCode: z.string().min(1), phoneCode: z.string().min(1), consents: consentInput }).parse(body); return this.login(await this.identity.wechat({...input,appId}), input.consents,appId); }
  @Post('customer/auth/sms/request') async sms(@Body() body: any,@Req()request?:any) { resolveMiniappAppId(request,body?.appId);const input = z.object({ mobile }).parse(body); await this.identity.requestSms(input.mobile); return { sent: true }; }
  @Post('customer/auth/sms/login') async smsLogin(@Body() body: any,@Req()request?:any) { const appId=resolveMiniappAppId(request,body?.appId);const input = z.object({ mobile, code: z.string().min(4).max(10), loginCode: z.string().optional(), consents: consentInput }).parse(body); return this.login(await this.identity.verifySms({...input,appId}), input.consents,appId); }
  @Post('customer/consents') accept(@Body() body: any, @Req() request: any) { const input = z.object({consents: consentInput}).parse(body); return this.db.serial(async tx => { await acceptConsents(tx, request.customer.id, input.consents, ['terms','privacy'], 'UPDATE'); return {accepted:true}; }); }
  @Post('customer/auth/bind-wechat') async bind(@Body() body: any, @Req() request: any) { const appId=resolveMiniappAppId(request,body?.appId);ensure((request.session.appId||miniappRegistry().legacyAppId)===appId,403,'MINIAPP_SESSION_MISMATCH','请在当前小程序重新登录');const identity = await this.identity.wechat({...z.object({ loginCode: z.string().min(1), phoneCode: z.string().min(1) }).parse(body),appId}); ensure(identity.mobile === request.customer.mobile, 409, 'IDENTITY_CONFLICT', '请使用当前账号手机号授权'); await this.db.serial(async tx=>{const customer=await tx.customer.findUniqueOrThrow({where:{id:request.customer.id}});await bindWechatIdentity(tx,customer,appId,identity.openId,miniappRegistry().legacyAppId);}); return { wechatBound: true }; }
  @Post('customer/auth/logout') async logout(@Req() request: any) { await this.db.customerSession.delete({ where: { id: request.session.id } }); return { success: true }; }
}
