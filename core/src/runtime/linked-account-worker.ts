export {};

/**
 * 本地 Worker 的收获关联有效性判断。
 *
 * evolution 的长期宿主用 credentialGeneration / sessionFacts 描述连接；
 * 3007 默认是线程 Worker，运行态集中在 worker.status.connection，并把
 * 每次启动的 sessionEpoch 镜像成账号的 sessionGeneration。这里只适配
 * 这两处本地形状，不改变调用方的安全边界。
 */
function isCurrentWorker(worker: any, account: any): boolean {
    if (!worker || worker.stopping || typeof worker.process?.send !== 'function'
        || !account || account.autoLogin === false) return false;
    const workerGeneration = String(worker.sessionGeneration || '');
    const accountGeneration = String(account.sessionGeneration || '');
    if (workerGeneration && accountGeneration && workerGeneration !== accountGeneration) return false;
    return worker.status?.connection?.connected === true;
}

function getWorker(workers: Record<string, any>, accountId: string): any {
    return Object.hasOwn(workers, accountId) ? workers[accountId] : null;
}

module.exports = { isCurrentWorker, getWorker };
