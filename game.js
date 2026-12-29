
// Racing simulation, HUD, camera and minimap.
const mapCanvas = $('map-canvas');
const mapCtx = mapCanvas.getContext('2d');

function wrap01(v) { return ((v % 1) + 1) % 1; }
function deltaProgress(a, b) { return wrap01(a - b); }

function drawMinimap() {
  const w = mapCanvas.width, h = mapCanvas.height;
  mapCtx.clearRect(0, 0, w, h);
  mapCtx.save();
  mapCtx.translate(3, 4); mapCtx.scale(.95, .95);
  mapCtx.beginPath();
  for (let i = 0; i <= 80; i++) {
    const p = trackCurve.getPointAt(i / 80);
    const x = 90 + p.x * 1.08, y = 60 + p.z * 1.25;
    i ? mapCtx.lineTo(x, y) : mapCtx.moveTo(x, y);
  }
  mapCtx.closePath(); mapCtx.strokeStyle = 'rgba(220,230,238,.32)'; mapCtx.lineWidth = 7; mapCtx.stroke();
  mapCtx.strokeStyle = 'rgba(204,255,88,.82)'; mapCtx.lineWidth = 1.5; mapCtx.stroke();
  const drawDot = (progress, color, size) => {
    const p = trackCurve.getPointAt(wrap01(progress));
    mapCtx.beginPath(); mapCtx.arc(90 + p.x * 1.08, 60 + p.z * 1.25, size, 0, Math.PI * 2);
    mapCtx.fillStyle = color; mapCtx.fill();
  };
  ai.forEach((a, i) => drawDot(a.progress, opponentColors[i], 3));
  drawDot(race.progress, '#caff58', 4.2);
  mapCtx.restore();
}

function updateAI(dt) {
  ai.forEach((a, i) => {
    a.progress = wrap01(a.progress + a.speed * dt / trackLength);
    const lapWave = Math.sin(race.elapsed * .16 + i * 1.7) * .32;
    carPose(rivals[i], a.progress, a.offset + lapWave);
    rivals[i].wheels.forEach(w => { w.steer.rotation.y += dt * 3; });
  });
}

function updatePlayer(dt) {
  const left = keys.a || keys.arrowleft || touch.left;
  const right = keys.d || keys.arrowright || touch.right;
  const gas = keys.w || keys.arrowup || touch.gas;
  const brake = keys.s || keys.arrowdown || keys[' '] || touch.brake;
  const steerInput = (right ? 1 : 0) - (left ? 1 : 0);
  race.steer += (steerInput - race.steer) * Math.min(1, dt * 7.5);

  const onTrack = nearestTrack(player.root.position.x, player.root.position.z);
  const offRoad = onTrack.distance > roadHalf + 1.1;
  if (gas) race.speed += (offRoad ? 13 : 19) * dt;
  else race.speed -= 5.5 * dt;
  if (brake) race.speed -= (offRoad ? 27 : 31) * dt;
  if (offRoad) { race.speed -= 12 * dt; race.penalty += dt * 0.15; }
  race.speed = THREE.MathUtils.clamp(race.speed, 0, offRoad ? 36 : 58);

  race.yaw -= race.steer * dt * (0.24 + race.speed * 0.012);
  const forward = new THREE.Vector3(-Math.sin(race.yaw), 0, -Math.cos(race.yaw));
  player.root.position.addScaledVector(forward, race.speed * dt);

  const nearest = nearestTrack(player.root.position.x, player.root.position.z);
  if (nearest.distance > roadHalf + 5.2) {
    const p = trackCurve.getPointAt(nearest.t), s = sideAt(nearest.t);
    const inward = nearest.distance > roadHalf + 5.2 ? roadHalf + 3.5 : roadHalf;
    player.root.position.x = p.x + s.x * THREE.MathUtils.clamp(player.root.position.x - p.x, -inward, inward);
    player.root.position.z = p.z + s.z * THREE.MathUtils.clamp(player.root.position.z - p.z, -inward, inward);
  }

  // Preserve closed-circuit progress and detect laps by crossing the start line.
  const nowTrack = nearestTrack(player.root.position.x, player.root.position.z);
  race.progress = nowTrack.t;
  if (race.lastT > .92 && race.progress < .08) {
    const lapTime = race.elapsed - race.previousLap;
    if (lapTime > 12) {
      if (lapTime < race.best) {
        race.best = lapTime;
        localStorage.setItem('apex-best', String(lapTime));
        $('best-time').textContent = formatTime(lapTime);
        showToast('NEW PERSONAL BEST');
      }
      race.previousLap = race.elapsed;
      race.lap++;
      $('lap-number').textContent = String(Math.min(race.lap + 1, 3)).padStart(2, '0');
      if (race.lap >= 3) finishRace();
      else showToast(`LAP ${race.lap + 1} / 3`);
    }
  }
  race.lastT = race.progress;

  player.root.rotation.y = race.yaw;
  player.body.rotation.z += ((-race.steer * Math.min(race.speed / 50, 1) * .035) - player.body.rotation.z) * Math.min(1, dt * 6);
  player.body.position.y = .03 + Math.sin(race.elapsed * 11) * Math.min(race.speed / 58, 1) * .008;
  player.wheels.forEach(w => {
    w.steer.rotation.y = w.front ? race.steer * .38 : 0;
    w.steer.children[0].rotation.x -= race.speed * dt * 2.13;
  });

  const kmh = Math.round(race.speed * 5.15);
  $('speed-value').textContent = String(kmh).padStart(3, '0');
  $('speed-bar').style.width = `${Math.min(100, kmh / 3)}%`;
  const gear = kmh < 8 ? 'N' : kmh < 55 ? '1' : kmh < 105 ? '2' : kmh < 155 ? '3' : kmh < 210 ? '4' : kmh < 255 ? '5' : '6';
  $('gear-value').textContent = gear;
  const rpm = gear === 'N' ? 4 : 18 + (kmh % 55) / 55 * 78;
  $('rpm-bar').style.width = `${Math.min(100, rpm)}%`;
  if (engineGain && engineOsc) {
    engineOsc.frequency.setTargetAtTime(55 + race.speed * 2.6 + rpm * .6, audioCtx.currentTime, .08);
  }
}

function updatePosition() {
  let ahead = 1;
  ai.forEach(a => {
    const gap = deltaProgress(a.progress, race.progress);
    if (gap < .5) ahead++;
  });
  $('position').textContent = String(ahead);
}

function updateCamera(dt) {
  const dir = new THREE.Vector3(-Math.sin(race.yaw), 0, -Math.cos(race.yaw));
  const desired = player.root.position.clone().addScaledVector(dir, -9.5);
  desired.y = 5.3;
  const look = player.root.position.clone().addScaledVector(dir, 8.5);
  look.y = 1.05;
  if (!camReady) { cameraPos.copy(desired); cameraTarget.copy(look); camReady = true; }
  const smoothing = 1 - Math.pow(.001, dt);
  cameraPos.lerp(desired, smoothing);
  cameraTarget.lerp(look, smoothing);
  camera.position.copy(cameraPos);
  camera.lookAt(cameraTarget);
  camera.fov += ((54 + Math.min(race.speed / 58, 1) * 7) - camera.fov) * smoothing;
  camera.updateProjectionMatrix();
}

function animate(now = performance.now()) {
  const dt = Math.min(.05, (now - lastFrame) / 1000 || 0);
  lastFrame = now;
  if (race.running) {
    race.elapsed += dt;
    $('race-time').textContent = formatTime(race.elapsed);
    updatePlayer(dt);
    updateAI(dt);
    updatePosition();
  } else {
    // Gentle grid / menu presentation even before the race starts.
    const menuTime = now * .001;
    if (!race.finished) {
      rivals.forEach((car, i) => {
        car.root.position.y = .03 + Math.sin(menuTime * 1.3 + i) * .008;
      });
    }
  }
  updateCamera(dt);
  drawMinimap();
  if (toastTimer > 0) {
    toastTimer -= dt;
    if (toastTimer <= 0) $('toast').classList.remove('show');
  }
  blurPass.uniforms.amount.value = race.running ? Math.min(.008, race.speed / 58 * .008) : 0;
  blurPass.uniforms.direction.value.set(-race.steer * .2, -.01);
  if (engineGain && engineOsc) engineGain.gain.setTargetAtTime(race.running ? .018 : .008, audioCtx.currentTime, .12);
  composer.render();
  requestAnimationFrame(animate);
}

window.addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});

resetRace();
$('loading').classList.add('hidden');
requestAnimationFrame(animate);
