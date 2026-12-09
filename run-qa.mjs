import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { getMongoDb, pgPool } from './src/db.js';

const base = 'http://localhost:3000';
let sqlId;
let mongoId;
let sqlDeleted = false;
let mongoDeleted = false;

async function request(path, method = 'GET', body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, data };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function run() {
  try {
    const health = await request('/health');
    assert(health.status === 200, `Health check failed: ${JSON.stringify(health)}`);
    console.log('Health: PASS (200)');

    const sqlCreated = await request('/api/sql/routes', 'POST', {
      slug: `qa-${randomUUID()}`,
      title: 'QA Route',
      initialStop: {
        stop_order: 1,
        title: 'QA Stop',
        latitude: 47.6097,
        longitude: -122.3422,
        media_url: 'https://example.com/qa.mp3',
        media_type: 'audio',
      },
    });
    assert(sqlCreated.status === 201, `SQL create failed: ${JSON.stringify(sqlCreated)}`);
    sqlId = sqlCreated.data.route.id;
    console.log('SQL create route + stop: PASS (201)');

    const sqlRead = await request(`/api/sql/routes/${sqlId}`);
    assert(sqlRead.status === 200 && sqlRead.data.stops.length === 1, `SQL read failed: ${JSON.stringify(sqlRead)}`);
    console.log('SQL read with joined stop: PASS (200)');

    const sqlUpdated = await request(`/api/sql/routes/${sqlId}`, 'PATCH', { title: 'QA Route Updated' });
    assert(sqlUpdated.status === 200 && sqlUpdated.data.title === 'QA Route Updated', `SQL update failed: ${JSON.stringify(sqlUpdated)}`);
    console.log('SQL route PATCH: PASS (200)');

    const fkTest = await request('/api/sql/stops', 'POST', {
      route_id: '00000000-0000-0000-0000-000000000000',
      stop_order: 2,
      title: 'Orphan',
      latitude: 47.61,
      longitude: -122.34,
      media_url: 'https://example.com/2.mp3',
      media_type: 'audio',
    });
    assert(fkTest.status === 400 && fkTest.data.code === '23503', `SQL FK check failed: ${JSON.stringify(fkTest)}`);
    console.log('SQL foreign-key rejection: PASS (400 / 23503)');

    const sqlDelete = await request(`/api/sql/routes/${sqlId}`, 'DELETE');
    assert(sqlDelete.status === 200, `SQL delete failed: ${JSON.stringify(sqlDelete)}`);
    sqlDeleted = true;
    const sqlCounts = await pgPool.query(
      'SELECT (SELECT COUNT(*)::int FROM tour_routes WHERE id = $1) AS routes, (SELECT COUNT(*)::int FROM trigger_stops WHERE route_id = $1) AS stops',
      [sqlId]
    );
    assert(sqlCounts.rows[0].routes === 0 && sqlCounts.rows[0].stops === 0, 'SQL route/stop cascade did not remove both rows');
    console.log('SQL delete + child cascade: PASS (route=0, stops=0)');

    const mongoCreated = await request('/api/nosql/routes', 'POST', {
      slug: `qa-${randomUUID()}`,
      title: 'Mongo QA Route',
    });
    assert(mongoCreated.status === 201, `Mongo create failed: ${JSON.stringify(mongoCreated)}`);
    mongoId = mongoCreated.data._id;
    console.log('Mongo create route: PASS (201)');

    const mongoPushed = await request(`/api/nosql/routes/${mongoId}/stops`, 'POST', {
      stopId: 'qa-stop',
      stopOrder: 1,
      title: 'Before Patch',
      radiusMeters: 25,
    });
    assert(mongoPushed.status === 200 && mongoPushed.data.stops.length === 1, `Mongo stop push failed: ${JSON.stringify(mongoPushed)}`);
    console.log('Mongo stop array push: PASS (200)');

    const mongoPatched = await request(`/api/nosql/routes/${mongoId}/stops/qa-stop`, 'PATCH', {
      title: 'After Patch',
      radiusMeters: 40,
    });
    const patchedStop = mongoPatched.data?.stops?.find((stop) => stop.stopId === 'qa-stop');
    assert(mongoPatched.status === 200 && patchedStop?.title === 'After Patch' && patchedStop.radiusMeters === 40, `Mongo stop patch failed: ${JSON.stringify(mongoPatched)}`);
    console.log('Mongo embedded stop PATCH: PASS (200)');

    const mongoDelete = await request(`/api/nosql/routes/${mongoId}`, 'DELETE');
    assert(mongoDelete.status === 200, `Mongo delete failed: ${JSON.stringify(mongoDelete)}`);
    mongoDeleted = true;
    const mongoReadAfterDelete = await request(`/api/nosql/routes/${mongoId}`);
    assert(mongoReadAfterDelete.status === 404, 'Mongo document still exists after deletion');
    console.log('Mongo route delete: PASS (200; subsequent GET=404)');
  } finally {
    if (sqlId && !sqlDeleted) {
      await pgPool.query('DELETE FROM tour_routes WHERE id = $1', [sqlId]);
    }
    if (mongoId && !mongoDeleted) {
      const db = await getMongoDb();
      await db.collection('route_guides').deleteOne({ _id: new ObjectId(mongoId) });
    }
    await pgPool.end();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});