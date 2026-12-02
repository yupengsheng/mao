import { BusinessException } from '../common/business-exception.js';
import { ErrorCode } from '../common/error-code.js';

/** 会话搜索进程内并发闸门：限制共享连接池上的慢查询，并按用户拒绝重复搜索。 */
export class SearchConcurrencyLimiter {
  private active = 0;
  private readonly activeByKey = new Map<string, number>();

  constructor(
    private readonly globalLimit: number = 2,
    private readonly perKeyLimit: number = 1,
  ) {}

  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const keyActive = this.activeByKey.get(key) ?? 0;
    if (this.active >= this.globalLimit || keyActive >= this.perKeyLimit) {
      throw new BusinessException(ErrorCode.SEARCH_BUSY);
    }
    this.active += 1;
    this.activeByKey.set(key, keyActive + 1);
    try {
      return await fn();
    } finally {
      this.active -= 1;
      const next = (this.activeByKey.get(key) ?? 1) - 1;
      if (next <= 0) this.activeByKey.delete(key);
      else this.activeByKey.set(key, next);
    }
  }
}
