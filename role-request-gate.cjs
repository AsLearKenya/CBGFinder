'use strict';
const policy = require('./search-policy');

class RoleRequestGate {
 constructor({limit = policy.roleConcurrency, taskLimit = policy.roleTaskLimit ?? Infinity, minInterval = policy.minRequestGapMs, now = Date.now} = {}) {
  this.limit = limit;
  this.taskLimit = taskLimit;
  this.minInterval = minInterval;
  this.now = now;
  this.roles = new Map();
  this.queue = [];
  this.active = 0;
  this.nextStart = 0;
  this.timer = null;
 }
 pool(id) {
  if (!this.roles.has(id)) this.roles.set(id, {active: 0, tasks: new Map(), blocked: '', probing: false});
  return this.roles.get(id);
 }
 snapshot(id) {
  const p = this.pool(id);
  return {active: p.active, queued: this.queue.filter(item => item.id === id).length, blocked: p.blocked, concurrency: this.limit};
 }
 resume(id) { this.pool(id).blocked = ''; }
 block(id, message) {
  this.pool(id).blocked = message;
  for (const item of this.queue.filter(item => item.id === id)) this.cancel(item, Error(message));
 }
 async probe(id, operation, {signal} = {}) {
  const p = this.pool(id);
  if (p.active || p.probing || this.queue.some(item => item.id === id)) throw Error('该角色正在请求，请稍候再检查');
  if (p.blocked && !/CAPTCHA_AUTH|MIBAO_AUTH|OTP_AUTH|ACCOUNT_RESTRICTED|保护性冻结|账号冻结|帐号冻结|验证码|验证|登录状态已失效/.test(p.blocked)) throw Error(p.blocked);
  signal?.throwIfAborted();
  p.probing = true;
  try { return await this.enqueue(id, operation, {signal, priority: 10}); }
  finally { p.probing = false; }
 }
 releaseTask(pool, id) {
  if (!id) return;
  const count = pool.tasks.get(id) - 1;
  if (count > 0) pool.tasks.set(id, count);
  else pool.tasks.delete(id);
 }
 promote(id, priorityKey, priority = 10) {
  for (const item of this.queue) if (item.id === id && item.priorityKey === priorityKey) item.priority = Math.max(item.priority, priority);
 }
 async run(id, operation, {signal, taskId, priority = 0, priorityKey} = {}) {
  const p = this.pool(id);
  signal?.throwIfAborted();
  if (p.blocked) throw Error(p.blocked);
  if (p.probing) throw Error('角色会话正在检查，请稍候');
  if (taskId && !p.tasks.has(taskId) && p.tasks.size >= this.taskLimit) throw Error(`同一角色最多同时运行${this.taskLimit}个任务，请等待已有任务完成`);
  if (taskId) p.tasks.set(taskId, (p.tasks.get(taskId) || 0) + 1);
  return this.enqueue(id, operation, {signal, taskId, priority: priority > 0 ? 10 : 0, priorityKey});
 }
 enqueue(id, operation, options) {
  return new Promise((resolve, reject) => {
   const item = {id, operation, resolve, reject, ...options};
   const abort = () => this.cancel(item, item.signal.reason);
   item.cleanup = () => item.signal?.removeEventListener('abort', abort);
   item.signal?.addEventListener('abort', abort, {once: true});
   this.queue.push(item);
   this.pump();
  });
 }
 cancel(item, error) {
  const index = this.queue.indexOf(item);
  if (index < 0) return;
  this.queue.splice(index, 1);
  item.cleanup();
  this.releaseTask(this.pool(item.id), item.taskId);
  item.reject(error);
 }
 pump() {
  while (this.queue.length && this.active < this.limit && !this.timer) {
   const wait = this.nextStart - this.now();
   if (wait > 0) {
    this.timer = setTimeout(() => { this.timer = null; this.pump(); }, wait);
    return;
   }
   const next = this.queue.reduce((first, item) => item.priority > first.priority ? item : first);
   this.queue.splice(this.queue.indexOf(next), 1);
   next.cleanup();
   const p = this.pool(next.id);
   p.active++;
   this.active++;
   this.nextStart = this.now() + this.minInterval;
   const work = Promise.resolve().then(() => { next.signal?.throwIfAborted(); return next.operation(); });
   work.finally(() => {
    this.active--;
    p.active--;
    this.releaseTask(p, next.taskId);
    this.pump();
   }).then(next.resolve, next.reject);
  }
 }
}
module.exports = {RoleRequestGate};
