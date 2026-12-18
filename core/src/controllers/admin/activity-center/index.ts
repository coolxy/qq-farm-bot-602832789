import type { Application } from 'express';
import type { AdminContext } from '../context';
import { mountCharityActivityRoutes } from './charity-routes';
import { createActivityRouteContext } from './context';
import { mountActivityOverviewRoutes } from './overview-routes';
import { mountQingMeiActivityRoutes } from './qingmei-routes';
import { mountQixiActivityRoutes } from './qixi-routes';
import { mountStellarActivityRoutes } from './stellar-routes';
import { mountYishuHuanfuActivityRoutes } from './yishuhuanfu-routes';
import { mountWeatherActivityRoutes } from './weather-routes';
import { mountPetDiaryRoutes } from './pet-diary-routes';
import { mountTravelActivityRoutes } from './travel-routes';
import { mountPetTravelRoutes } from './pet-travel-routes';

function mountActivityCenterRoutes(app: Application, ctx: AdminContext): void {
    const routes = createActivityRouteContext(app, ctx);
    mountActivityOverviewRoutes(routes);
    mountStellarActivityRoutes(routes);
    mountYishuHuanfuActivityRoutes(routes);
    mountQingMeiActivityRoutes(routes);
    mountQixiActivityRoutes(routes);
    mountCharityActivityRoutes(routes);
    mountWeatherActivityRoutes(routes);
    mountPetDiaryRoutes(routes);
    mountTravelActivityRoutes(routes);
    mountPetTravelRoutes(routes);
}

module.exports = { mountActivityCenterRoutes };
