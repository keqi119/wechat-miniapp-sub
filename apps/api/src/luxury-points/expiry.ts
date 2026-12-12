import {Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit} from '@nestjs/common';
import {Db} from '../common/db';
import {postExpiredLuxuryPoints} from './persistence';

@Injectable()
export class LuxuryPointsExpiryScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LuxuryPointsExpiryScheduler.name);
  private timer?: NodeJS.Timeout;
  private work?: Promise<void>;
  private stopped = false;

  constructor(@Inject(Db) private readonly db: Db) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    const tick = () => {
      if (this.work || this.stopped) return;
      this.work = this.scan(new Date()).catch(() => this.logger.warn('积分到期扫描未完成，下次自动重试。'))
        .finally(() => { this.work = undefined; });
    };
    this.timer = setInterval(tick, 60_000);
    this.timer.unref();
    tick();
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearInterval(this.timer);
    await this.work;
  }

  private async scan(at: Date) {
    const accounts = await this.db.luxuryPointsAccount.findMany({
      where: {nextExpiryAt: {lte: at}}, orderBy: [{nextExpiryAt: 'asc'}, {customerId: 'asc'}],
      select: {customerId: true}, take: 100,
    });
    for (const {customerId} of accounts) {
      if (this.stopped) break;
      try { await this.db.serial(tx => postExpiredLuxuryPoints(tx, customerId, at)); }
      catch { this.logger.warn('一项到期积分待核对。'); }
    }
  }
}
