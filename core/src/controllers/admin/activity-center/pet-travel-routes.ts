import type { Request } from 'express';
import type { ActivityRouteContext } from './types';

/**
 * 宠物游历（evolution `/api/activity/pet-travel` 一比一契约）。
 * 前端 TravelPanel / TravelParty / TravelCards 直接消费这些路径：
 *   GET  ''        → 面板（policy + travel）
 *   GET  '/diaries'?cursor= → 游历日记分页
 *   GET  '/friends' → 同游好友 / 收到的邀请
 *   GET  '/cards'?card= → 明信片图册
 *   POST '/policy'  → 保存托管策略（需 revision）
 *   POST '/action'  → 手动动作（需 stamp）
 */
export function mountPetTravelRoutes({ app, ctx, withAccount, mountGet }: ActivityRouteContext): void {
    mountGet('/api/activity/pet-travel', 'getPetTravel');
    app.get('/api/activity/pet-travel/diaries', withAccount((accountId: string, req: Request) => (
        ctx.provider.getPetDiaries(accountId, req.query?.cursor)
    )));
    mountGet('/api/activity/pet-travel/friends', 'getTravelFriends');
    app.get('/api/activity/pet-travel/cards', withAccount((accountId: string, req: Request) => (
        ctx.provider.getTravelCards(accountId, req.query?.card)
    )));
    app.post('/api/activity/pet-travel/policy', withAccount((accountId: string, req: Request) => (
        ctx.provider.setPetTravelPolicy(accountId, req.body)
    )));
    app.post('/api/activity/pet-travel/action', withAccount((accountId: string, req: Request) => (
        ctx.provider.runPetTravelAction(accountId, req.body)
    )));
}
