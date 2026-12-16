import express from 'express';

function calculateDistanceKm(lat1, lon1, lat2, lon2) {
  const toRad = (v) => (v * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return c * R;
}

function normalizeFacilityType(rawType) {
  const cleanType = rawType || 'Hospital';
  if (cleanType.toLowerCase().includes('hospital') || cleanType === 'ఆసుపత్రి') {
    return 'Hospital';
  }
  if (cleanType === 'PHC') {
    return 'Primary Health Centre (PHC)';
  }
  if (cleanType === 'CHC') {
    return 'Community Health Centre (CHC)';
  }
  return cleanType;
}

/**
 * Builds the health facilities router preserving the array contract expected by the Leaflet map UI.
 */
export function createFacilityRouter({ getFacilities, getCache, setCache }) {
  const router = express.Router();

  router.get('/api/facilities', async (req, res) => {
    const type = typeof req.query.type === 'string' ? req.query.type.trim().slice(0, 60) : '';
    const district = typeof req.query.district === 'string' ? req.query.district.trim().slice(0, 80) : '';
    const locale = typeof req.query.locale === 'string' ? req.query.locale.trim().slice(0, 10) : 'en';
    const parsedLimit = parseInt(req.query.limit, 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 2000) : 2000;

    const rawLat = req.query.lat;
    const rawLng = req.query.lng;
    let userLat = null;
    let userLng = null;

    if (rawLat !== undefined && rawLng !== undefined && rawLat !== '' && rawLng !== '') {
      const parsedLat = parseFloat(rawLat);
      const parsedLng = parseFloat(rawLng);
      if (
        !Number.isFinite(parsedLat) || !Number.isFinite(parsedLng) ||
        parsedLat < -90 || parsedLat > 90 || parsedLng < -180 || parsedLng > 180
      ) {
        return res.status(400).json({ error: 'Valid lat [-90, 90] and lng [-180, 180] coordinates required.' });
      }
      userLat = parsedLat;
      userLng = parsedLng;
    }

    const cacheKey = `facilities:${userLat ?? ''}:${userLng ?? ''}:${type}:${district}:${limit}:${locale}`;
    const cached = await getCache(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    let results = [...getFacilities()];

    if (type && type !== 'all' && type !== 'none') {
      const upperType = type.toUpperCase();
      results = results.filter((f) => {
        const fType = (f.type || f.facility_type || '').toUpperCase();
        return fType === upperType || fType.includes(upperType);
      });
    }

    if (district) {
      const lowerDist = district.toLowerCase();
      results = results.filter((f) => (f.district || '').toLowerCase().includes(lowerDist));
    }

    if (userLat !== null && userLng !== null) {
      results = results.map((f) => {
        const fLat = Number(f.lat !== undefined ? f.lat : f.latitude);
        const fLng = Number(f.lng !== undefined ? f.lng : f.longitude);
        if (Number.isFinite(fLat) && Number.isFinite(fLng)) {
          const d = calculateDistanceKm(userLat, userLng, fLat, fLng);
          return { ...f, distance_km: Number(d.toFixed(2)) };
        }
        return f;
      });
      results.sort((a, b) => (a.distance_km ?? 9999) - (b.distance_km ?? 9999));
    }

    const localizedResults = results.slice(0, limit).map((f) => {
      const cleanType = normalizeFacilityType(f.type || f.facility_type);
      return {
        ...f,
        locale: locale || 'en',
        type: cleanType,
        facility_type: cleanType,
      };
    });

    await setCache(cacheKey, localizedResults, 3600);
    return res.json(localizedResults);
  });

  router.get('/api/facilities/nearby', (req, res) => {
    const lat = parseFloat(req.query.lat);
    const lng = parseFloat(req.query.lng);
    const parsedRadius = parseFloat(req.query.radius ?? '15');
    const radius = Number.isFinite(parsedRadius) ? Math.min(Math.max(parsedRadius, 1), 500) : 15;
    const type = typeof req.query.type === 'string' ? req.query.type.trim().slice(0, 60) : 'all';

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return res.status(400).json({ error: 'Valid lat and lng coordinates required.' });
    }

    let results = getFacilities()
      .map((f) => {
        const fLat = Number(f.lat !== undefined ? f.lat : f.latitude);
        const fLng = Number(f.lng !== undefined ? f.lng : f.longitude);
        if (!Number.isFinite(fLat) || !Number.isFinite(fLng)) return null;
        const dist = calculateDistanceKm(lat, lng, fLat, fLng);
        return dist <= radius ? { ...f, distance_km: Number(dist.toFixed(2)) } : null;
      })
      .filter(Boolean);

    if (type && type !== 'all') {
      const upper = type.toUpperCase();
      results = results.filter((f) => (f.type || f.facility_type || '').toUpperCase().includes(upper));
    }

    results.sort((a, b) => a.distance_km - b.distance_km);

    return res.json({
      success: true,
      user_location: { lat, lng },
      radius_km: radius,
      type_filter: type,
      count: results.length,
      facilities: results,
    });
  });

  router.get('/local-locations', (req, res) => {
    return res.json({
      status: 'success',
      locations: [
        { name: 'Dr. NTR University of Health Sciences Hospital', type: 'Teaching Hospital', district: 'Vijayawada' },
        { name: 'King George Hospital (KGH)', type: 'Government General Hospital', district: 'Visakhapatnam' },
        { name: 'Guntur Medical College & Hospital', type: 'Government General Hospital', district: 'Guntur' },
        { name: 'Sri Venkateswara Institute of Medical Sciences (SVIMS)', type: 'Super Specialty Hospital', district: 'Tirupati' },
      ],
    });
  });

  return router;
}
