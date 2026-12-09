import express from 'express';
import { ObjectId } from 'mongodb';
import { pgPool, getMongoDb } from './db.js';

const app = express();
app.use(express.json());

// Health check route (does not require PostgreSQL or MongoDB)
app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

// -------------------- SQL (PostgreSQL) ENDPOINTS --------------------

// Create a route + optional initial stop in a transaction
app.post('/api/sql/routes', async (req, res) => {
  const { slug, title, city = 'Seattle', initialStop } = req.body;
  if (!slug || !title) {
    return res.status(400).json({ error: 'slug and title are required' });
  }

  let client;
  try {
    client = await pgPool.connect();
    await client.query('BEGIN');

    const routeResult = await client.query(
      `INSERT INTO tour_routes (slug, title, city)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [slug, title, city]
    );
    const route = routeResult.rows[0];

    let stop = null;
    if (initialStop) {
      const stopResult = await client.query(
        `INSERT INTO trigger_stops
          (route_id, stop_order, title, latitude, longitude, radius_meters, media_url, media_type)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [
          route.id,
          initialStop.stop_order,
          initialStop.title,
          initialStop.latitude,
          initialStop.longitude,
          initialStop.radius_meters ?? 35,
          initialStop.media_url,
          initialStop.media_type,
        ]
      );
      stop = stopResult.rows[0];
    }

    await client.query('COMMIT');
    res.status(201).json({ route, stop });
  } catch (err) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (_) {
        // Ignore rollback error if connection never established
      }
    }
    console.error('SQL POST /api/sql/routes error:', err);
    res.status(400).json({ error: err.message, code: err.code });
  } finally {
    if (client) client.release();
  }
});

// Insert a child stop (tests FK constraint when route_id is invalid)
app.post('/api/sql/stops', async (req, res) => {
  const {
    route_id,
    stop_order,
    title,
    latitude,
    longitude,
    radius_meters = 35,
    media_url,
    media_type,
  } = req.body;

  try {
    const result = await pgPool.query(
      `INSERT INTO trigger_stops
        (route_id, stop_order, title, latitude, longitude, radius_meters, media_url, media_type)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [route_id, stop_order, title, latitude, longitude, radius_meters, media_url, media_type]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(400).json({ error: err.message, code: err.code });
  }
});

// List all routes with joined stops
app.get('/api/sql/routes', async (_req, res) => {
  try {
    const result = await pgPool.query(
      `SELECT
         r.id, r.slug, r.title, r.city, r.created_at,
         COALESCE(
           json_agg(
             json_build_object(
               'id', s.id,
               'stop_order', s.stop_order,
               'title', s.title,
               'latitude', s.latitude,
               'longitude', s.longitude,
               'media_type', s.media_type
             ) ORDER BY s.stop_order
           ) FILTER (WHERE s.id IS NOT NULL),
           '[]'
         ) AS stops
       FROM tour_routes r
       LEFT JOIN trigger_stops s ON s.route_id = r.id
       GROUP BY r.id
       ORDER BY r.created_at DESC`
    );
    res.json(result.rows);
  } catch (err) {
    res.status(400).json({ error: err.message, code: err.code });
  }
});

// Read route by ID with joined stops
app.get('/api/sql/routes/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pgPool.query(
      `SELECT
         r.*,
         COALESCE(
           json_agg(s ORDER BY s.stop_order) FILTER (WHERE s.id IS NOT NULL),
           '[]'
         ) AS stops
       FROM tour_routes r
       LEFT JOIN trigger_stops s ON s.route_id = r.id
       WHERE r.id = $1
       GROUP BY r.id`,
      [id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Route not found' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    res.status(400).json({ error: err.message, code: err.code });
  }
});

// Update route title
app.patch('/api/sql/routes/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { title } = req.body;
    const result = await pgPool.query(
      `UPDATE tour_routes
       SET title = COALESCE($1, title), updated_at = NOW()
       WHERE id = $2
       RETURNING *`,
      [title, id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Route not found' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    res.status(400).json({ error: err.message, code: err.code });
  }
});

// Delete route (cascades to trigger_stops)
app.delete('/api/sql/routes/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await pgPool.query(
      `DELETE FROM tour_routes WHERE id = $1 RETURNING id`,
      [id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Route not found' });
    }
    res.json({ deleted: true, id: result.rows[0].id });
  } catch (err) {
    res.status(400).json({ error: err.message, code: err.code });
  }
});

// -------------------- NoSQL (MongoDB) ENDPOINTS --------------------

// Create embedded route document
app.post('/api/nosql/routes', async (req, res) => {
  const db = await getMongoDb();
  const { slug, title, city = 'Seattle', stops = [] } = req.body;
  if (!slug || !title) {
    return res.status(400).json({ error: 'slug and title are required' });
  }

  const doc = {
    slug,
    title,
    city,
    stops,
    updatedAt: new Date(),
  };
  const insertResult = await db.collection('route_guides').insertOne(doc);
  res.status(201).json({ _id: insertResult.insertedId, ...doc });
});

// List all embedded route documents (single query, no join)
app.get('/api/nosql/routes', async (_req, res) => {
  const db = await getMongoDb();
  const docs = await db.collection('route_guides').find({}).toArray();
  res.json(docs);
});

// Read single embedded route document by ID
app.get('/api/nosql/routes/:id', async (req, res) => {
  const db = await getMongoDb();
  if (!ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ error: 'Invalid ObjectId' });
  }
  const doc = await db
    .collection('route_guides')
    .findOne({ _id: new ObjectId(req.params.id) });
  if (!doc) {
    return res.status(404).json({ error: 'Document not found' });
  }
  res.json(doc);
});

// Push a new embedded stop into the stops array
app.post('/api/nosql/routes/:id/stops', async (req, res) => {
  const db = await getMongoDb();
  if (!ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ error: 'Invalid ObjectId' });
  }
  const result = await db.collection('route_guides').findOneAndUpdate(
    { _id: new ObjectId(req.params.id) },
    {
      $push: { stops: req.body },
      $set: { updatedAt: new Date() },
    },
    { returnDocument: 'after' }
  );
  if (!result) {
    return res.status(404).json({ error: 'Document not found' });
  }
  res.json(result);
});

// Atomically update an embedded stop field
app.patch('/api/nosql/routes/:id/stops/:stopId', async (req, res) => {
  const db = await getMongoDb();
  if (!ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ error: 'Invalid ObjectId' });
  }
  const { title, radiusMeters } = req.body;
  const setFields = { updatedAt: new Date() };
  if (title !== undefined) setFields['stops.$.title'] = title;
  if (radiusMeters !== undefined) setFields['stops.$.radiusMeters'] = radiusMeters;

  const result = await db.collection('route_guides').findOneAndUpdate(
    { _id: new ObjectId(req.params.id), 'stops.stopId': req.params.stopId },
    { $set: setFields },
    { returnDocument: 'after' }
  );
  if (!result) {
    return res.status(404).json({ error: 'Route or stop not found' });
  }
  res.json(result);
});

// Delete document
app.delete('/api/nosql/routes/:id', async (req, res) => {
  const db = await getMongoDb();
  if (!ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ error: 'Invalid ObjectId' });
  }
  const result = await db
    .collection('route_guides')
    .deleteOne({ _id: new ObjectId(req.params.id) });
  if (result.deletedCount === 0) {
    return res.status(404).json({ error: 'Document not found' });
  }
  res.json({ deleted: true, id: req.params.id });
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Polyglot CRUD server running on http://localhost:${port}`);
});