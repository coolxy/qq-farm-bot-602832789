'use strict';

/**
 * STAGING SHIM (evolution-ranch-new) — delegates E ranch-service's bag read to
 * the LOCAL warehouse service.
 *
 * E's ranch-service.js uses this module only through:
 *   readFarmBag: () => require('./bag-reader').getBag(2500)
 *
 * Local source: services/warehouse.ts -> getBag(options?: { fresh?: boolean })
 * It returns the decoded BagReply (with item_bag.items), which is the shape
 * E's consumers expect from a bag read. E's getBag(timeout) takes a timeout arg
 * that we intentionally ignore here (local getBag does not accept one); the
 * numeric arg from ranch-service (2500) is therefore irrelevant to the local
 * implementation and safe to drop.
 */

const warehouse = require('../services/warehouse');

function getBagItems(reply) {
  return warehouse.getBagItems(reply);
}

async function getBag(_timeout) {
  return warehouse.getBag();
}

module.exports = { getBag, getBagItems };
