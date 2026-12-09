CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE tour_routes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(120) NOT NULL UNIQUE,
  title VARCHAR(200) NOT NULL,
  city VARCHAR(100) NOT NULL DEFAULT 'Seattle',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE trigger_stops (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  route_id UUID NOT NULL REFERENCES tour_routes(id) ON DELETE CASCADE,
  stop_order INT NOT NULL CHECK (stop_order > 0),
  title VARCHAR(200) NOT NULL,
  latitude NUMERIC(9, 6) NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude NUMERIC(9, 6) NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  radius_meters INT NOT NULL DEFAULT 35 CHECK (radius_meters > 0),
  media_url TEXT NOT NULL,
  media_type VARCHAR(20) NOT NULL CHECK (media_type IN ('audio', 'video')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (route_id, stop_order)
);

CREATE INDEX idx_trigger_stops_route_id ON trigger_stops(route_id);
CREATE INDEX idx_trigger_stops_coords ON trigger_stops(latitude, longitude);