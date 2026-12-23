'use strict';

/**
 * STAGING SHIM (evolution-ranch-new) — delegates E ranch-service's friend-api
 * surface to the LOCAL friend services. Does NOT copy E's full friend graph.
 *
 * E's ranch-service.js touches this module through exactly these members:
 *   - getRosterSnapshot()               -> { gids, names, ranchExcluded? , ... }
 *   - getEffectiveKnownQqFriendGids()   -> number[]
 *   - inFriendQuietHours()              -> boolean
 *   - setRanchRosterListener(cb)        -> unsubscribe fn
 *   - onFriendRemoved?(cb)              -> unsubscribe fn
 *
 * Local sources:
 *   - roster-events.ts        getRosterSnapshot / setRanchRosterListener / onFriendRemoved
 *   - gid-manager.ts          getEffectiveKnownQqFriendGids
 *   - friend/visit-strategy   inFriendQuietHours
 */

const rosterEvents = require('../services/friend/roster-events');
const gidManager = require('../services/friend/gid-manager');
const visitStrategy = require('../services/friend/visit-strategy');

function getRosterSnapshot() {
  return rosterEvents.getRosterSnapshot();
}

function getEffectiveKnownQqFriendGids() {
  try {
    return gidManager.getEffectiveKnownQqFriendGids() || [];
  } catch {
    return [];
  }
}

function inFriendQuietHours(now) {
  return visitStrategy.inFriendQuietHours(now);
}

function setRanchRosterListener(listener) {
  return rosterEvents.setRanchRosterListener(listener);
}

function onFriendRemoved(listener) {
  return rosterEvents.onFriendRemoved(listener);
}

module.exports = {
  getRosterSnapshot,
  getEffectiveKnownQqFriendGids,
  inFriendQuietHours,
  setRanchRosterListener,
  onFriendRemoved,
};
