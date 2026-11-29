'use strict';

const $ = (id) => document.getElementById(id);
const API = '/api';

let issues = [];
let departments = [];
let map = null;
let marker = null;
let issueMarkerLayer = null;
let cameraStream = null;
let capturedPhotoFile = null;

let staffToken = sessionStorage.getItem('janaseva_staff_token') || '';
let staffUser = JSON.parse(sessionStorage.getItem('janaseva_staff_user') || 'null');

const STATUS = ['Submitted', 'Assigned', 'Verified', 'In Progress', 'Resolved'];

const esc = (v = '') =>
  String(v).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));

const dateText = v =>
  v ? new Date(v).toLocaleString([], {
    dateStyle: 'medium',
    timeStyle: 'short'
  }) : '—';

const statusClass = s =>
  'status-' + String(s || 'submitted').toLowerCase().replace(/\s+/g, '-');

const shortId = id =>
  String(id || '').length > 16
    ? String(id).slice(0, 8).toUpperCase()
    : String(id || '').toUpperCase();


async function request(url, options = {}) {
  const headers = { ...(options.headers || {}) };

  if (staffToken) {
    headers.Authorization = `Bearer ${staffToken}`;
  }

  if (
    options.body &&
    !(options.body instanceof FormData) &&
    !headers['Content-Type']
  ) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(url, { ...options, headers });

  const type = res.headers.get('content-type') || '';

  const data = type.includes('application/json')
    ? await res.json()
    : await res.text();

  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }

  return data;
}


function showMessage(id, msg, success = false) {
  const el = $(id);

  if (!el) return;

  el.textContent = msg;
  el.classList.toggle('success', success);
}


// ==========================================
// MAP
// ==========================================

function initMap() {
  if (!window.L || map) return;

  map = L.map('map', {
    scrollWheelZoom: true,
    dragging: true,
    touchZoom: true,
    doubleClickZoom: true,
    boxZoom: true,
    keyboard: true,
    zoomControl: true
  }).setView([11.0168, 76.9558], 12);

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap'
  }).addTo(map);

  issueMarkerLayer = L.layerGroup().addTo(map);

  map.on('click', e => {
    setLocation(e.latlng.lat, e.latlng.lng, true);
  });

  setTimeout(() => map.invalidateSize(true), 300);

  window.addEventListener('resize', () => {
    if (map) map.invalidateSize();
  });

  document.querySelectorAll('a[href="#report"]').forEach(a => {
    a.addEventListener('click', () => {
      setTimeout(() => map.invalidateSize(true), 350);
    });
  });
}


function setLocation(lat, lon, pan = false) {
  $('latitude').value = Number(lat).toFixed(6);
  $('longitude').value = Number(lon).toFixed(6);

  $('location-label').textContent =
    `Location selected: ${Number(lat).toFixed(4)}, ${Number(lon).toFixed(4)}`;

  if (map) {
    if (marker) {
      marker.setLatLng([lat, lon]);
    } else {
      marker = L.marker([lat, lon]).addTo(map);
    }

    if (pan) {
      map.setView([lat, lon], 16);
    }
  }
}


function renderIssueMarkers() {
  if (!map || !issueMarkerLayer) return;

  issueMarkerLayer.clearLayers();

  const valid = issues.filter(x =>
    Number.isFinite(Number(x.latitude)) &&
    Number.isFinite(Number(x.longitude)) &&
    x.latitude !== null &&
    x.longitude !== null
  );

  valid.forEach(x => {
    const lat = Number(x.latitude);
    const lon = Number(x.longitude);

    const popup = `
      <div class="janaseva-map-popup">
        <b>${esc(x.title || x.category || 'Civic complaint')}</b>
        <br>
        <span>${esc(x.status || 'Submitted')}</span>
        <br>
        <small>${esc(x.address || 'Reported location')}</small>
        <br>
        <button
          type="button"
          class="map-popup-detail"
          data-map-detail="${esc(x.id)}">
          View complaint
        </button>
      </div>
    `;

    L.marker([lat, lon])
      .bindPopup(popup)
      .addTo(issueMarkerLayer);
  });

  if (valid.length === 1) {
    map.setView([
      Number(valid[0].latitude),
      Number(valid[0].longitude)
    ], 14);

  } else if (valid.length > 1) {
    const bounds = L.latLngBounds(
      valid.map(x => [
        Number(x.latitude),
        Number(x.longitude)
      ])
    );

    map.fitBounds(bounds, {
      padding: [30, 30],
      maxZoom: 14
    });
  }
}


// ==========================================
// PUBLIC COMPLAINTS
// ==========================================

async function loadPublic() {
  try {
    issues = await request(`${API}/issues`);

    renderStats();
    renderPublicList();
    renderIssueMarkers();

  } catch (e) {
    $('complaints-list').innerHTML =
      `<div class="loading-state">
        Could not load complaints. ${esc(e.message)}
      </div>`;
  }
}


function renderStats() {
  const total = issues.length;

  const done = issues.filter(
    x => x.status === 'Resolved'
  ).length;

  const progress = issues.filter(
    x => ['Assigned', 'Verified', 'In Progress'].includes(x.status)
  ).length;

  const high = issues.filter(
    x => ['High', 'Critical'].includes(x.priority) ||
      Number(x.priorityScore) >= 70
  ).length;

  $('total-count').textContent = total;
  $('progress-count').textContent = progress;
  $('resolved-count').textContent = done;
  $('high-count').textContent = high;
}


function issueCard(x, staff = false) {
  const image = x.imageUrl
    ? `<img src="${esc(x.imageUrl)}" alt="Complaint evidence" loading="lazy">`
    : '⌖';

  return `
    <article class="complaint-card">

      <div class="complaint-thumb">
        ${image}
      </div>

      <div class="complaint-info">

        <div class="complaint-topline">
          <span class="status-pill ${statusClass(x.status)}">
            ${esc(x.status || 'Submitted')}
          </span>

          <span class="priority-pill">
            ${esc(x.priority || 'Normal')}
          </span>
        </div>

        <h3>${esc(x.title || x.category || 'Civic complaint')}</h3>

        <p>${esc(x.description || '')}</p>

        <div class="complaint-meta">
          <span>ID <b>${esc(shortId(x.id))}</b></span>
          <span>${esc(x.category || 'Other')}</span>
          <span>${esc(dateText(x.createdAt))}</span>
        </div>

        <div class="card-actions">
          <button class="small-link" data-detail="${esc(x.id)}">
            View details & history →
          </button>
        </div>

      </div>
    </article>
  `;
}


function renderPublicList() {
  const q = ($('public-search').value || '').toLowerCase();
  const st = $('status-filter').value;

  const rows = issues.filter(x =>
    (!st || x.status === st) &&
    (
      !q ||
      [x.id, x.category, x.description, x.address, x.status]
        .some(v => String(v || '').toLowerCase().includes(q))
    )
  );

  $('complaints-list').innerHTML =
    rows.length ? rows.map(x => issueCard(x)).join('') : '';

  $('empty-state').classList.toggle('hidden', rows.length !== 0);
}


// ==========================================
// COMPLAINT DETAILS AND HISTORY
// ==========================================

async function openDetails(id) {
  const x = issues.find(i => i.id === id);

  if (!x) return;

  const target = $('detail-content');

  target.innerHTML = `
    <div class="eyebrow">COMPLAINT DETAILS</div>

    <h2 class="detail-title">
      ${esc(x.title || x.category)}
    </h2>

    <div class="detail-meta">
      <span class="status-pill ${statusClass(x.status)}">
        ${esc(x.status)}
      </span>

      <span class="priority-pill">
        ${esc(x.priority || 'Normal')} priority
      </span>
    </div>

    <p class="detail-desc">
      ${esc(x.description)}
    </p>

    ${
      x.imageUrl
        ? `<img class="detail-image"
             src="${esc(x.imageUrl)}"
             alt="Complaint photo">`
        : ''
    }

    <p class="detail-desc">
      <b>Complaint ID:</b> ${esc(x.id)}
      <br>

      <b>Category:</b> ${esc(x.category)}
      <br>

      <b>Location:</b> ${esc(x.address || 'Map location selected')}
      <br>

      <b>Coordinates:</b>
      ${x.latitude ?? '—'}, ${x.longitude ?? '—'}
      <br>

      <b>Department:</b>
      ${esc(departments.find(d => d.id === x.departmentId)?.name || 'Not assigned')}
      <br>

      <b>Reported:</b> ${esc(dateText(x.createdAt))}
      <br>

      <b>SLA due:</b> ${esc(dateText(x.slaDueAt))}
    </p>

    <h3 style="font:800 13px Manrope;margin:20px 0 0">
      Status history
    </h3>

    <div id="detail-history" class="history-list">
      Loading history…
    </div>
  `;

  $('detail-modal').classList.remove('hidden');

  try {
    const history = await request(
      `${API}/issues/${encodeURIComponent(id)}/history`
    );

    $('detail-history').innerHTML = history.length
      ? history.map(h => `
          <div class="history-item">
            <b>${esc(h.new_status || 'Update')}</b>

            <small>
              ${esc(dateText(h.created_at))}
              · ${esc(h.actor_role || 'system')}
              ${h.note ? ' · ' + esc(h.note) : ''}
            </small>
          </div>
        `).join('')
      : '<small>No history available.</small>';

  } catch (e) {
    $('detail-history').textContent = 'History unavailable.';
  }
}


async function loadDepartments() {
  try {
    departments = await request(`${API}/departments`);
  } catch (e) {
    departments = [];
  }
}


// ==========================================
// CAMERA-ONLY PHOTO EVIDENCE
// ==========================================

// Disable the ordinary file picker.
// Users must capture evidence using the camera.

$('image').disabled = true;
$('image').hidden = true;

const imagePickerLabel = document.querySelector('label[for="image"]');

if (imagePickerLabel) {
  imagePickerLabel.hidden = true;
}

$('camera-btn').textContent = '📷 Open camera (required)';


// Open the camera.

$('camera-btn').addEventListener('click', async () => {
  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Camera access is not supported in this browser.');
    }

    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' }
      },
      audio: false
    });

    $('camera-video').srcObject = cameraStream;
    $('camera-panel').classList.remove('hidden');

  } catch (err) {
    showMessage(
      'form-message',
      err.message ||
      'Unable to access camera. Allow camera permission and use HTTPS or localhost.'
    );
  }
});


// Stop the camera.

function closeCamera() {
  if (cameraStream) {
    cameraStream.getTracks().forEach(t => t.stop());
    cameraStream = null;
  }

  $('camera-video').srcObject = null;
  $('camera-panel').classList.add('hidden');
}

$('close-camera').addEventListener('click', closeCamera);


// Capture a new photo.

$('capture-photo').addEventListener('click', () => {
  const video = $('camera-video');
  const canvas = $('camera-canvas');

  if (!video.videoWidth) {
    showMessage('form-message', 'Camera is not ready. Please try again.');
    return;
  }

  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;

  canvas.getContext('2d').drawImage(
    video,
    0,
    0,
    canvas.width,
    canvas.height
  );

  canvas.toBlob(blob => {
    if (!blob) {
      showMessage('form-message', 'Could not capture the photo. Try again.');
      return;
    }

    const file = new File(
      [blob],
      `janaseva-${Date.now()}.jpg`,
      { type: 'image/jpeg' }
    );

    if (file.size > 5 * 1024 * 1024) {
      showMessage(
        'form-message',
        'Captured image is larger than 5 MB. Please capture again.'
      );
      return;
    }

    capturedPhotoFile = file;

    $('image-preview').innerHTML = `
      Captured photo:
      ${esc(file.name)}
      (${(file.size / 1024 / 1024).toFixed(2)} MB)

      <img
        src="${URL.createObjectURL(file)}"
        alt="Captured evidence preview">

      <button
        type="button"
        id="retake-photo"
        class="small-link">
        Retake photo
      </button>
    `;

    closeCamera();

  }, 'image/jpeg', 0.88);
});


// Retake the photo.

document.addEventListener('click', e => {
  if (e.target.closest('#retake-photo')) {
    $('image-preview').innerHTML = '';
    capturedPhotoFile = null;
    $('camera-btn').click();
  }
});


// ==========================================
// SUBMIT COMPLAINT
// ==========================================

$('issue-form').addEventListener('submit', async e => {
  e.preventDefault();

  const btn = $('submit-btn');

  btn.disabled = true;
  btn.textContent = 'Submitting…';

  showMessage('form-message', '');

  try {
    // Photo is compulsory.
    if (!capturedPhotoFile) {
      throw new Error(
        'A camera photo is required. Please open the camera and capture the complaint evidence.'
      );
    }

    const fd = new FormData();

    fd.append('category', $('category').value);
    fd.append('description', $('description').value.trim());
    fd.append('latitude', $('latitude').value);
    fd.append('longitude', $('longitude').value);
    fd.append('address', $('address').value.trim());

    const selectedSeverity = Number($('severity').value);

    fd.append(
      'severity',
      String(
        Number.isFinite(selectedSeverity)
          ? Math.max(1, Math.min(100, selectedSeverity))
          : 50
      )
    );

    // Attach the camera-captured image.
    fd.append(
      'image',
      capturedPhotoFile,
      capturedPhotoFile.name
    );

    const result = await request(`${API}/issues`, {
      method: 'POST',
      body: fd
    });

    showMessage(
      'form-message',
      `Complaint submitted. Your complaint ID is ${result.issue.id}`,
      true
    );

    $('issue-form').reset();

    closeCamera();

    capturedPhotoFile = null;

    $('image-preview').innerHTML = '';
    $('char-count').textContent = '0 / 1000';

    if (marker) {
      map.removeLayer(marker);
      marker = null;
    }

    $('location-label').textContent =
      'Or click directly on the map';

    await loadPublic();

    if (result.possibleDuplicates?.length) {
      showMessage(
        'form-message',
        `Submitted. ID: ${result.issue.id}. We found ${result.possibleDuplicates.length} possibly related report(s); the official team can review them.`,
        true
      );
    }

    $('track-id').value = result.issue.id;

    $('track-result').innerHTML = `
      <b>Saved successfully.</b>
      <br>
      Complaint ID:
      <code>${esc(result.issue.id)}</code>
    `;

  } catch (err) {
    showMessage('form-message', err.message);

  } finally {
    btn.disabled = false;
    btn.innerHTML = 'Submit complaint <span>→</span>';
  }
});


$('description').addEventListener('input', e => {
  $('char-count').textContent =
    `${e.target.value.length} / 1000`;
});


// ==========================================
// LOCATION SEARCH
// ==========================================

$('search-location-btn').addEventListener('click', async () => {
  const q = $('location-search').value.trim();

  if (!q) return;

  const btn = $('search-location-btn');

  btn.disabled = true;
  btn.textContent = 'Searching…';

  try {
    const url =
      `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(q)}`;

    const r = await fetch(url, {
      headers: { 'Accept-Language': 'en' }
    });

    if (!r.ok) {
      throw new Error('Map search is unavailable.');
    }

    const data = await r.json();

    if (!data.length) {
      throw new Error('No matching location found.');
    }

    setLocation(
      Number(data[0].lat),
      Number(data[0].lon),
      true
    );

    $('address').value =
      data[0].display_name.slice(0, 180);

  } catch (err) {
    showMessage('form-message', err.message);

  } finally {
    btn.disabled = false;
    btn.textContent = 'Search map';
  }
});


$('location-search').addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('search-location-btn').click();
  }
});


// ==========================================
// GPS LOCATION
// ==========================================

$('gps-btn').addEventListener('click', () => {
  if (!navigator.geolocation) {
    showMessage(
      'form-message',
      'Geolocation is not supported by this browser.'
    );
    return;
  }

  $('gps-btn').disabled = true;
  $('gps-btn').textContent = 'Locating…';

  navigator.geolocation.getCurrentPosition(
    p => {
      setLocation(
        p.coords.latitude,
        p.coords.longitude,
        true
      );

      $('gps-btn').disabled = false;
      $('gps-btn').textContent = '◎ Use my current location';
    },

    err => {
      showMessage(
        'form-message',
        err.message || 'Could not get your location.'
      );

      $('gps-btn').disabled = false;
      $('gps-btn').textContent = '◎ Use my current location';
    },

    {
      enableHighAccuracy: true,
      timeout: 12000
    }
  );
});


// ==========================================
// PUBLIC SEARCH AND FILTERS
// ==========================================

$('refresh-btn').addEventListener('click', loadPublic);

$('public-search').addEventListener('input', renderPublicList);

$('status-filter').addEventListener('change', renderPublicList);

$('complaints-list').addEventListener('click', e => {
  const b = e.target.closest('[data-detail]');

  if (b) {
    openDetails(b.dataset.detail);
  }
});


// ==========================================
// TRACK COMPLAINT
// ==========================================

$('track-form').addEventListener('submit', async e => {
  e.preventDefault();

  const id = $('track-id').value.trim();

  $('track-result').textContent = 'Searching…';

  try {
    let x = issues.find(
      i => i.id.toLowerCase() === id.toLowerCase()
    );

    if (!x) {
      await loadPublic();

      x = issues.find(
        i => i.id.toLowerCase() === id.toLowerCase()
      );
    }

    if (!x) {
      $('track-result').textContent =
        'No complaint found with that ID. Check the ID and try again.';
      return;
    }

    $('track-result').innerHTML = `
      <b>${esc(x.title || x.category)}</b>
      <br>

      Status:
      <span class="status-pill ${statusClass(x.status)}">
        ${esc(x.status)}
      </span>

      <br>

      Last updated:
      ${esc(dateText(x.updatedAt || x.createdAt))}

      <br>

      <button
        class="small-link"
        type="button"
        data-track-detail="${esc(x.id)}">
        View full history →
      </button>
    `;

  } catch (err) {
    $('track-result').textContent = err.message;
  }
});


$('track-result').addEventListener('click', e => {
  const b = e.target.closest('[data-track-detail]');

  if (b) {
    openDetails(b.dataset.trackDetail);
  }
});


// ==========================================
// MODAL CLOSE
// ==========================================

document.addEventListener('click', e => {
  const c = e.target.closest('[data-close]');

  if (c) {
    $(c.dataset.close).classList.add('hidden');
  }
});


// ==========================================
// STAFF LOGIN
// ==========================================

function openStaff() {
  $('staff-screen').classList.remove('hidden');
  $('login-panel').classList.remove('hidden');
  $('staff-workspace').classList.add('hidden');

  if (staffToken && staffUser) {
    showWorkspace();
  }
}

$('staff-login-open').addEventListener('click', openStaff);

$('staff-back').addEventListener('click', () => {
  $('staff-screen').classList.add('hidden');
});

$('toggle-password').addEventListener('click', () => {
  $('password').type =
    $('password').type === 'password' ? 'text' : 'password';
});


$('login-form').addEventListener('submit', async e => {
  e.preventDefault();

  const btn = $('login-btn');

  btn.disabled = true;

  showMessage('login-message', '');

  try {
    const data = await request(`${API}/auth/login`, {
      method: 'POST',
      body: JSON.stringify({
        username: $('username').value.trim(),
        password: $('password').value
      })
    });

    if (data.role !== $('staff-role').value) {
      throw new Error(
        'This account does not match the selected portal.'
      );
    }

    staffToken = data.token;

    staffUser = {
      username: data.username,
      role: data.role
    };

    sessionStorage.setItem(
      'janaseva_staff_token',
      staffToken
    );

    sessionStorage.setItem(
      'janaseva_staff_user',
      JSON.stringify(staffUser)
    );

    $('password').value = '';

    await showWorkspace();

  } catch (err) {
    showMessage('login-message', err.message);

  } finally {
    btn.disabled = false;
  }
});


// ==========================================
// STAFF WORKSPACE
// ==========================================

async function showWorkspace() {
  $('login-panel').classList.add('hidden');
  $('staff-workspace').classList.remove('hidden');

  $('staff-name').textContent = staffUser.username;

  $('staff-role-label').textContent =
    staffUser.role.toUpperCase();

  $('workspace-title').textContent =
    staffUser.role === 'official'
      ? 'Government official dashboard'
      : 'Field worker dashboard';

  $('workspace-subtitle').textContent =
    staffUser.role === 'official'
      ? 'Review complaints, assign departments and manage the full resolution workflow.'
      : 'Review assigned public complaints and update field verification and work progress.';

  await loadDepartments();
  await loadPublic();

  renderAnalytics();
  renderStaffList();
}


// ==========================================
// STAFF ANALYTICS
// ==========================================

function renderAnalytics() {
  const total = issues.length;

  const counts = STATUS.reduce((o, s) => {
    o[s] = issues.filter(x => x.status === s).length;
    return o;
  }, {});

  const overdue = issues.filter(x =>
    x.status !== 'Resolved' &&
    x.slaDueAt &&
    new Date(x.slaDueAt) < new Date()
  ).length;

  const cards = [
    ['Total complaints', total],
    ['In progress', counts['In Progress'] + counts.Verified],
    ['Resolved', counts.Resolved],
    ['SLA overdue', overdue]
  ];

  $('analytics-cards').innerHTML = cards.map(([a, b]) => `
    <div class="workspace-stat">
      <small>${esc(a)}</small>
      <strong>${b}</strong>
    </div>
  `).join('');

  const categories = issues.reduce((a, x) => {
    a[x.category || 'Other'] =
      (a[x.category || 'Other'] || 0) + 1;
    return a;
  }, {});

  const depts = issues.reduce((a, x) => {
    const name =
      departments.find(d => d.id === x.departmentId)?.name ||
      'Unassigned';

    a[name] = (a[name] || 0) + 1;

    return a;
  }, {});

  const makeBox = (title, obj) => {
    const entries = Object.entries(obj)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);

    const max = Math.max(
      1,
      ...entries.map(x => x[1])
    );

    return `
      <div class="analytics-box">
        <h3>${esc(title)}</h3>

        ${
          entries.length
            ? entries.map(([k, v]) => `
                <div class="analytics-row">

                  <div class="analytics-label">
                    <span>${esc(k)}</span>
                    <b>${v}</b>
                  </div>

                  <div class="analytics-track">
                    <div
                      class="analytics-fill"
                      style="width:${v / max * 100}%">
                    </div>
                  </div>

                </div>
              `).join('')
            : '<small>No data yet.</small>'
        }
      </div>
    `;
  };

  $('analytics-breakdown').innerHTML =
    makeBox('BY STATUS', counts) +
    makeBox('BY CATEGORY', categories) +
    makeBox('BY DEPARTMENT', depts);
}


// ==========================================
// STAFF COMPLAINT LIST
// ==========================================

function renderStaffList() {
  const q = ($('staff-search').value || '').toLowerCase();
  const st = $('staff-status-filter').value;

  const rows = issues.filter(x =>
    (!st || x.status === st) &&
    (
      !q ||
      [x.id, x.category, x.description, x.address]
        .some(v => String(v || '').toLowerCase().includes(q))
    )
  );

  $('staff-complaints').innerHTML = rows.length
    ? rows.map(x => {
        const canOfficial = staffUser?.role === 'official';

        const statuses = canOfficial
          ? STATUS
          : ['Verified', 'In Progress'];

        const deptOptions = departments.map(d => `
          <option
            value="${esc(d.id)}"
            ${d.id === x.departmentId ? 'selected' : ''}>
            ${esc(d.name)}
          </option>
        `).join('');

        return `
          <article class="staff-issue">

            <div>

              <div class="complaint-topline">
                <span class="status-pill ${statusClass(x.status)}">
                  ${esc(x.status)}
                </span>

                <span class="priority-pill">
                  ${esc(x.priority || 'Normal')}
                </span>
              </div>

              <h3>
                ${esc(x.title || x.category)}
                <span style="font:500 9px 'DM Sans';color:#93a0b0">
                  · ${esc(shortId(x.id))}
                </span>
              </h3>

              <p>
                ${esc(x.description)}
                <br><br>

                <b>Category:</b>
                ${esc(x.category)}

                &nbsp;

                <b>Location:</b>
                ${esc(x.address || 'Map pin')}

                <br>

                <b>Reported:</b>
                ${esc(dateText(x.createdAt))}

                &nbsp;

                <b>Due:</b>
                ${esc(dateText(x.slaDueAt))}

                <br>

                <b>Department:</b>
                ${esc(departments.find(d => d.id === x.departmentId)?.name || 'Not assigned')}
              </p>

              <button
                class="small-link"
                style="margin-top:12px"
                data-detail="${esc(x.id)}">
                View complaint & history →
              </button>

            </div>

            <div class="staff-controls">

              ${
                canOfficial
                  ? `
                    <label>Assign department</label>

                    <select data-dept="${esc(x.id)}">
                      <option value="">Choose department</option>
                      ${deptOptions}
                    </select>

                    <button
                      class="btn btn-soft"
                      data-assign="${esc(x.id)}">
                      Assign department
                    </button>
                  `
                  : ''
              }

              <label>Update status</label>

              <select data-status="${esc(x.id)}">
                <option value="">Select status</option>

                ${statuses.map(s => `
                  <option ${s === x.status ? 'selected' : ''}>
                    ${esc(s)}
                  </option>
                `).join('')}
              </select>

              <input
                data-note="${esc(x.id)}"
                placeholder="Optional update note">

              <button
                class="btn btn-primary"
                data-update="${esc(x.id)}">
                Save update
              </button>

            </div>

          </article>
        `;
      }).join('')
    : '<div class="empty-state">No complaints found.</div>';
}


// ==========================================
// STAFF ACTIONS
// ==========================================

$('staff-complaints').addEventListener('click', async e => {
  const detail = e.target.closest('[data-detail]');
  const assign = e.target.closest('[data-assign]');
  const update = e.target.closest('[data-update]');

  if (detail) {
    openDetails(detail.dataset.detail);
    return;
  }

  if (!assign && !update) return;

  try {
    if (assign) {
      const id = assign.dataset.assign;

      const select = document.querySelector(
        `[data-dept="${CSS.escape(id)}"]`
      );

      const departmentId = select ? select.value : '';

      if (!departmentId) {
        throw new Error('Choose a department first.');
      }

      assign.disabled = true;

      await request(
        `${API}/issues/${encodeURIComponent(id)}/assign`,
        {
          method: 'PATCH',
          body: JSON.stringify({ departmentId })
        }
      );
    }

    if (update) {
      const id = update.dataset.update;

      const select = document.querySelector(
        `[data-status="${CSS.escape(id)}"]`
      );

      const noteInput = document.querySelector(
        `[data-note="${CSS.escape(id)}"]`
      );

      const status = select ? select.value : '';
      const note = noteInput ? noteInput.value : '';

      if (!status) {
        throw new Error('Choose a status first.');
      }

      update.disabled = true;

      await request(
        `${API}/issues/${encodeURIComponent(id)}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status, note })
        }
      );
    }

    await loadPublic();

    renderAnalytics();
    renderStaffList();

  } catch (err) {
    alert(err.message);

    if (assign) assign.disabled = false;
    if (update) update.disabled = false;
  }
});


// ==========================================
// MAP POPUP DETAILS
// ==========================================

document.addEventListener('click', e => {
  const b = e.target.closest('[data-map-detail]');

  if (b) {
    openDetails(b.dataset.mapDetail);
  }
});


// ==========================================
// STAFF FILTERS AND REFRESH
// ==========================================

$('staff-search').addEventListener('input', renderStaffList);

$('staff-status-filter').addEventListener('change', renderStaffList);

$('staff-refresh').addEventListener('click', async () => {
  await loadPublic();

  renderAnalytics();
  renderStaffList();
});


// ==========================================
// LOGOUT
// ==========================================

$('logout-btn').addEventListener('click', () => {
  staffToken = '';
  staffUser = null;

  sessionStorage.removeItem('janaseva_staff_token');
  sessionStorage.removeItem('janaseva_staff_user');

  $('staff-workspace').classList.add('hidden');
  $('login-panel').classList.remove('hidden');

  showMessage(
    'login-message',
    'You have signed out.',
    true
  );
});


// ==========================================
// INITIALIZE WEBSITE
// ==========================================

$('year').textContent = new Date().getFullYear();

(async () => {
  try {
    await request(`${API}/health`);

    await loadDepartments();

    initMap();

    await loadPublic();

    if (staffToken && staffUser) {
      openStaff();
    }

  } catch (e) {
    $('complaints-list').innerHTML = `
      <div class="loading-state">
        JANASEVA server is not connected yet.
        Start the Node.js server and configure Supabase to load live complaints.

        <br>

        <small>${esc(e.message)}</small>
      </div>
    `;

    initMap();
  }
})();
