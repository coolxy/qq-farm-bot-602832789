'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeHarvestLinks } = require('../dist/models/store/harvest-links');

const accounts = [
    { id: '1', platform: 'qq', username: 'owner', uin: '10001', qq: '10001' },
    { id: '2', platform: 'qq', username: 'owner', uin: '10002', qq: '10002' },
    { id: '3', platform: 'qq', username: 'owner', uin: '10003', qq: '10003' },
    { id: '4', platform: 'wx', username: 'owner', wxid: 'wx-4' },
    { id: '5', platform: 'qq', username: 'other', uin: '10005', qq: '10005' },
];

function link(altAccountId, mainAccountId, linkId = `${altAccountId}-${mainAccountId}`) {
    return { altAccountId, mainAccountId, linkId };
}

test('harvest links retain valid same-platform, independent identities', () => {
    assert.deepEqual(normalizeHarvestLinks([link('2', '1')], accounts), [link('2', '1')]);
});

test('harvest links reject self-link, cross-platform and shared identity', () => {
    const sharedIdentityAccounts = accounts.map(account => account.id === '2' ? { ...account, gid: '90001' }
        : account.id === '1' ? { ...account, gid: '90001' } : account);
    assert.deepEqual(normalizeHarvestLinks([
        link('1', '1'),
        link('2', '4'),
        link('1', '2', 'same-gid'),
        link('2', '5'),
    ], sharedIdentityAccounts), [link('2', '5')]);
});

test('harvest links reject overlapping main/alt roles and duplicate small accounts', () => {
    assert.deepEqual(normalizeHarvestLinks([
        link('2', '1'),
        link('3', '2'),
        link('2', '3', 'duplicate-alt'),
    ], accounts), [link('2', '1')]);
});

test('harvest links discard missing accounts and malformed link IDs', () => {
    assert.deepEqual(normalizeHarvestLinks([
        link('2', '404'),
        { altAccountId: '2', mainAccountId: '1', linkId: '' },
    ], accounts), []);
});
