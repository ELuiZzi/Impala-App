import assert from 'node:assert/strict';
import { test } from 'node:test';
import { looksLikeLink, parseChannels, parsePodcasts } from '../src/subscriptions/channelResults.ts';

const runs = (t) => ({ runs: [{ text: t }] });
const channel = (id, title, sub, vid, badge = false) => ({
  channelRenderer: {
    channelId: id,
    title: { simpleText: title },
    subscriberCountText: sub && { simpleText: sub },
    videoCountText: vid && runs(vid),
    ownerBadges: badge ? [{}] : undefined,
    thumbnail: { thumbnails: [{ url: '//yt3.ggpht.com/a=s88', width: 88 }, { url: '//yt3.ggpht.com/a=s176', width: 176 }] },
  },
});
const response = (items) => ({
  contents: { twoColumnSearchResultsRenderer: { primaryContents: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: items } }] } } } },
});
const ID = (n) => `UC${String(n).padStart(22, 'x')}`;

test('canales: @usuario y suscriptores en su sitio, sin canales «- Tema»', () => {
  const r = parseChannels(
    response([
      channel(ID(1), 'Farid Dieck', '@FaridDieckOficial', '13,8 M de suscriptores', true),
      { shelfRenderer: {} },
      channel(ID(2), 'Dieck Docs', '@DieckDocks', '4,77 M de suscriptores', true),
      channel(ID(3), 'Farid Dieck - Tema', '7,12 K suscriptores', null),
      channel(ID(1), 'Farid Dieck', '@FaridDieckOficial', '13,8 M de suscriptores', true),
      channel(ID(4), 'Sin usuario', '500 suscriptores', null),
    ]),
  );
  assert.deepEqual(
    r.map((c) => [c.title, c.handle, c.subscribers, c.verified]),
    [
      ['Farid Dieck', '@FaridDieckOficial', '13,8 M de suscriptores', true],
      ['Dieck Docs', '@DieckDocks', '4,77 M de suscriptores', true],
      ['Sin usuario', null, '500 suscriptores', false],
    ],
  );
  assert.equal(r[0].image, 'https://yt3.ggpht.com/a=s176');
});

test('canales: respuesta vacía o rara, y el límite', () => {
  assert.deepEqual(parseChannels(null), []);
  assert.deepEqual(parseChannels({}), []);
  const many = response(Array.from({ length: 20 }, (_, i) => channel(ID(i + 10), `C${i}`, null, null)));
  assert.equal(parseChannels(many, 5).length, 5);
});

test('podcasts: solo con feed, sin repetir', () => {
  const r = parsePodcasts({
    results: [
      { collectionName: 'La Cotorrisa', artistName: 'La Cotorrisa Podcast', feedUrl: 'https://feeds.simplecast.com/xE9e0As4', artworkUrl600: 'https://img/600.jpg' },
      { collectionName: 'Sin feed', artistName: 'X' },
      { collectionName: 'La Cotorrisa', feedUrl: 'https://feeds.simplecast.com/xE9e0As4' },
      { collectionName: 'Otro', feedUrl: 'https://anchor.fm/s/1/podcast/rss', artworkUrl100: 'https://img/100.jpg' },
    ],
  });
  assert.deepEqual(
    r.map((p) => [p.title, p.author, p.image]),
    [
      ['La Cotorrisa', 'La Cotorrisa Podcast', 'https://img/600.jpg'],
      ['Otro', null, 'https://img/100.jpg'],
    ],
  );
});

test('enlace o nombre', () => {
  for (const v of ['https://www.youtube.com/@FaridDieckOficial', 'youtube.com/watch?v=abc', '@FaridDieckOficial', ID(1), 'feeds.simplecast.com/xE9e0As4'])
    assert.equal(looksLikeLink(v), true, v);
  for (const v of ['Farid Dieck', 'la cotorrisa', 'Slobotzky', 'Dr. Simi', 'misa 7 a.m.']) assert.equal(looksLikeLink(v), false, v);
});
