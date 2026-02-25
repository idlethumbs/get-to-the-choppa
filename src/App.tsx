import { useState, useEffect } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import L from 'leaflet';
import { LocateFixed, Activity } from 'lucide-react';
import './index.css';

// Fix for default leaflet icons
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

// Custom Icons
const choppaIcon = L.divIcon({
  className: 'custom-div-icon',
  html: "<div class='choppa-marker'><svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><path d='M3 9h18'/><path d='M12 2v10'/><path d='m2 22 20-8'/><path d='m22 22-20-8'/></svg></div>",
  iconSize: [30, 30],
  iconAnchor: [15, 15]
});

const userIcon = L.divIcon({
  className: 'custom-div-icon',
  html: "<div class='user-marker'></div>",
  iconSize: [20, 20],
  iconAnchor: [10, 10]
});

interface Location {
  lat: number;
  lng: number;
}

interface ChoppaData {
  icao24: string;
  callsign: string;
  origin_country: string;
  lat: number;
  lng: number;
  velocity: number;
  distance: number;
}

// Component to recenter map when target changes
function MapController({ center, zoom }: { center: [number, number], zoom: number }) {
  const map = useMap();
  useEffect(() => {
    map.flyTo(center, zoom, {
      duration: 2,
      easeLinearity: 0.25
    });
  }, [center, zoom, map]);
  return null;
}

// Haversine formula for distance (km)
function getDistance(lat1: number, lon1: number, lat2: number, lon2: number) {
  const R = 6371; // Radius of the earth in km
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const d = R * c;
  return d;
}

function App() {
  const [userLoc, setUserLoc] = useState<Location | null>(null);
  const [choppa, setChoppa] = useState<ChoppaData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState('SYSTEM ONLINE. AWAITING COMMAND.');

  // Default center roughly US or global
  const defaultCenter: [number, number] = [39.8283, -98.5795];

  const getUserLocation = () => {
    setLoading(true);
    setError(null);
    setStatusMsg('ACQUIRING BIOMETRIC COORDINATES...');

    if (!navigator.geolocation) {
      setError('Geolocation is not supported by your browser');
      setLoading(false);
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const loc = {
          lat: position.coords.latitude,
          lng: position.coords.longitude
        };
        setUserLoc(loc);
        setStatusMsg('COORDINATES LOCKED. READY FOR EXTRACTION.');
        setLoading(false);
      },
      () => {
        setError('Unable to retrieve your location. Check permissions.');
        setLoading(false);
        setStatusMsg('ERROR: SENSOR FAILURE');
      },
      { enableHighAccuracy: true }
    );
  };

  const getToTheChoppa = async () => {
    if (!userLoc) {
      setError('Must acquire user location first!');
      return;
    }

    setLoading(true);
    setError(null);
    setStatusMsg('SCANNING AIRSPACE FOR EXTRACTION VEHICLES...');

    try {
      // Create a bounding box for our search (roughly +/- 2 degrees lat/lng ~ 220km)
      const lamin = userLoc.lat - 2.0;
      const lomin = userLoc.lng - 2.0;
      const lamax = userLoc.lat + 2.0;
      const lomax = userLoc.lng + 2.0;

      // Note: OpenSky API has rate limits. Bounding box queries are faster and lighter.
      const url = `https://opensky-network.org/api/states/all?lamin=${lamin}&lomin=${lomin}&lamax=${lamax}&lomax=${lomax}`;

      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`API Tactical Error: ${response.status}`);
      }

      const data = await response.json();

      if (!data.states || data.states.length === 0) {
        throw new Error('No aircraft detected in vicinity! WE ARE STRANDED!');
      }

      // Aircraft state vector parsing based on OpenSky documentation:
      // [0]=icao24, [1]=callsign, [2]=origin_country, [5]=longitude, [6]=latitude, [9]=velocity
      // We will identify the nearest aircraft.
      // (Using category to filter to helicopters if possible (param 17==6) but sometimes it's missing, so we'll fallback to nearest any aircraft/heli)

      let nearest: ChoppaData | null = null;
      let minDistance = Infinity;

      data.states.forEach((state: any[]) => {
        const lng = state[5];
        const lat = state[6];
        // state[17] is category, 6 is often helicopter

        if (lat && lng) {
          // If we want STRICTLY helicopters, we could uncomment this:
          // if (state[17] !== 6) return; 

          const dist = getDistance(userLoc.lat, userLoc.lng, lat, lng);
          if (dist < minDistance) {
            minDistance = dist;
            nearest = {
              icao24: state[0],
              callsign: (state[1] || 'UNKNOWN').trim(),
              origin_country: state[2],
              lat,
              lng,
              velocity: state[9] ? Math.round(state[9] * 3.6) : 0, // convert m/s to km/h
              distance: Math.round(dist * 10) / 10
            };
          }
        }
      });

      if (nearest) {
        setChoppa(nearest);
        setStatusMsg('TARGET ACQUIRED! EXTRACTION IMMINENT!');
      } else {
        throw new Error("No choppas found! You're on your own, soldier!");
      }

    } catch (err: any) {
      setError(err.message || 'Unknown tactical failure');
      setStatusMsg('SCAN FAILED. RETRY IMMEDIATELY.');
    } finally {
      setLoading(false);
    }
  };

  const getMapCenter = (): [number, number] => {
    if (choppa) return [choppa.lat, choppa.lng];
    if (userLoc) return [userLoc.lat, userLoc.lng];
    return defaultCenter;
  };

  const currentZoom = choppa ? 12 : (userLoc ? 10 : 4);

  return (
    <div className="app-layout">
      <header className="header">
        <div className="title-container">
          <h1>GET TO THE CHOPPA</h1>
          <p>TACTICAL EXTRACTION PROTOCOL</p>
        </div>
        <div style={{ color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '10px' }}>
          <Activity size={24} className="pulse-icon" /> <span>SYS_SECURE</span>
        </div>
      </header>

      <main className="main-content">
        <aside className="sidebar">
          {error && <div style={{ color: 'var(--accent)', border: '1px solid var(--accent)', padding: '10px', backgroundColor: 'rgba(255,0,0,0.1)' }}>WARNING: {error}</div>}

          <div className="status-panel">
            <h2>TACTICAL FEED</h2>
            <div className="info-row">
              <span className="info-label">STATUS:</span>
              <span className="info-value">{statusMsg}</span>
            </div>
            {loading && <div style={{ marginTop: '10px', color: 'var(--primary)' }}><div className="loader"></div> PROCESSING...</div>}
          </div>

          <button
            className="action-btn"
            onClick={getUserLocation}
            disabled={loading}
            style={{ borderColor: userLoc ? 'var(--primary)' : 'var(--accent)', color: userLoc ? 'var(--primary)' : 'var(--accent)' }}
          >
            <LocateFixed size={20} style={{ marginRight: '10px', verticalAlign: 'middle' }} />
            {userLoc ? 'COORD REFRESH' : 'LOCATE POSITION'}
          </button>

          <button
            className="action-btn"
            onClick={getToTheChoppa}
            disabled={!userLoc || loading}
            style={{ fontSize: '1.8rem', padding: '1.5rem', fontWeight: 800 }}
          >
            COMMAND DEPLOY
          </button>

          {choppa && (
            <div className="status-panel" style={{ borderColor: 'var(--accent)', background: 'rgba(255,0,0,0.1)' }}>
              <h2 style={{ color: 'var(--accent)', borderColor: 'var(--accent)' }}>TARGET DATA</h2>
              <div className="info-row"><span className="info-label">CALLSIGN:</span> <span className="info-value">{choppa.callsign}</span></div>
              <div className="info-row"><span className="info-label">DISTANCE:</span> <span className="info-value">{choppa.distance} KM</span></div>
              <div className="info-row"><span className="info-label">SPEED:</span> <span className="info-value">{choppa.velocity} KM/H</span></div>
              <div className="info-row"><span className="info-label">ORIGIN:</span> <span className="info-value">{choppa.origin_country}</span></div>
            </div>
          )}

          <img src="/arnie.png" alt="Commander Arnie" className="arnie-portrait" />

        </aside>

        <div className="map-container">
          {choppa && <div className="target-overlay"></div>}
          <MapContainer center={defaultCenter} zoom={4} style={{ height: '100%', width: '100%' }} zoomControl={false}>
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            {userLoc && (
              <Marker position={[userLoc.lat, userLoc.lng]} icon={userIcon}>
                <Popup>YOU ARE HERE. SURVIVE.</Popup>
              </Marker>
            )}
            {choppa && (
              <Marker position={[choppa.lat, choppa.lng]} icon={choppaIcon}>
                <Popup className="tactical-popup">
                  <strong>CHOPPA: {choppa.callsign}</strong><br />
                  MOVE. MOVE. MOVE.
                </Popup>
              </Marker>
            )}
            <MapController center={getMapCenter()} zoom={currentZoom} />
          </MapContainer>
        </div>
      </main>
    </div>
  );
}

export default App;
