const state = {
  arrayType: "wenner",
  sequenceMode: "profiling",
  electrodeCount: 20,
  maxLevel: 2,
  sequenceIndex: 0,
  autoPlay: false,
  hoveredId: null,
  walkthroughActive: false,
  walkthroughIndex: 0,
  playbackSpeed: 3,
  timer: null,
};

const controls = {
  arrayType: document.getElementById("arrayType"),
  sequenceMode: document.getElementById("sequenceMode"),
  electrodeCount: document.getElementById("electrodeCount"),
  maxLevel: document.getElementById("maxLevel"),
  sequenceIndex: document.getElementById("sequenceIndex"),
  walkthroughPosition: document.getElementById("walkthroughPosition"),
  playbackSpeed: document.getElementById("playbackSpeed"),
};
const walkthroughButton = document.getElementById("walkthroughButton");

const outputs = {
  electrodeCountValue: document.getElementById("electrodeCountValue"),
  maxLevelValue: document.getElementById("maxLevelValue"),
  sequenceIndexValue: document.getElementById("sequenceIndexValue"),
  walkthroughPositionValue: document.getElementById("walkthroughPositionValue"),
  measurementSummary: document.getElementById("measurementSummary"),
  arrayCaption: document.getElementById("arrayCaption"),
  walkthroughHint: document.getElementById("walkthroughHint"),
};

const lineSvg = document.getElementById("lineSvg");
const pseudoSvg = document.getElementById("pseudoSvg");

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function createSvgElement(tag, attrs = {}, text = "") {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
  if (text) {
    node.textContent = text;
  }
  return node;
}

function toX(index, total, width, leftPad = 70, rightPad = 50) {
  const usable = width - leftPad - rightPad;
  return leftPad + (index / (total - 1)) * usable;
}

function computePseudoPoint(arrayType, electrodes, level) {
  if (arrayType === "wenner") {
    return {
      x: (electrodes.A + electrodes.B) / 2,
      depth: 0.55 * level,
    };
  }

  if (arrayType === "dipole-dipole") {
    const currentCenter = (electrodes.A + electrodes.B) / 2;
    const potentialCenter = (electrodes.M + electrodes.N) / 2;
    return {
      x: (currentCenter + potentialCenter) / 2,
      depth: 0.72 * level,
    };
  }

  return {
    x: (electrodes.A + electrodes.B) / 2,
    depth: 0.48 * ((electrodes.B - electrodes.A) / 2),
  };
}

function generateFullSurvey(arrayType, electrodeCount, maxLevel) {
  const configs = [];
  let counter = 0;

  if (arrayType === "wenner") {
    for (let level = 1; level <= maxLevel; level += 1) {
      const span = 3 * level;
      for (let start = 0; start + span < electrodeCount; start += 1) {
        const electrodes = { A: start, M: start + level, N: start + 2 * level, B: start + 3 * level };
        const pseudo = computePseudoPoint(arrayType, electrodes, level);
        configs.push({
          id: `wenner-${counter += 1}`,
          type: arrayType,
          level,
          family: `a=${level}`,
          electrodes,
          pseudoX: pseudo.x,
          pseudoDepth: pseudo.depth,
          sequence: "profiling",
        });
      }
    }
  }

  if (arrayType === "dipole-dipole") {
    for (let level = 1; level <= maxLevel; level += 1) {
      const span = level + 3;
      for (let start = 0; start + span < electrodeCount; start += 1) {
        const electrodes = { A: start, B: start + 1, M: start + level + 1, N: start + level + 2 };
        const pseudo = computePseudoPoint(arrayType, electrodes, level);
        configs.push({
          id: `dipole-${counter += 1}`,
          type: arrayType,
          level,
          family: `n=${level}`,
          electrodes,
          pseudoX: pseudo.x,
          pseudoDepth: pseudo.depth,
          sequence: "profiling",
        });
      }
    }
  }

  if (arrayType === "schlumberger") {
    for (let level = 1; level <= maxLevel; level += 1) {
      const currentHalfSpan = level + 1;
      const potentialHalfSpan = Math.max(1, Math.ceil(level / 2));
      for (let center = currentHalfSpan; center < electrodeCount - currentHalfSpan; center += 1) {
        if (center - potentialHalfSpan < 0 || center + potentialHalfSpan >= electrodeCount) {
          continue;
        }
        const electrodes = {
          A: center - currentHalfSpan,
          M: center - potentialHalfSpan,
          N: center + potentialHalfSpan,
          B: center + currentHalfSpan,
        };
        const pseudo = computePseudoPoint(arrayType, electrodes, level);
        configs.push({
          id: `sch-${counter += 1}`,
          type: arrayType,
          level,
          family: `AB/2=${currentHalfSpan}`,
          electrodes,
          pseudoX: pseudo.x,
          pseudoDepth: pseudo.depth,
          sequence: "profiling",
        });
      }
    }
  }

  return configs;
}

function generateSequence(arrayType, mode, electrodeCount, maxLevel) {
  const fullSurvey = generateFullSurvey(arrayType, electrodeCount, maxLevel);
  const sequence = [];
  const centerTarget = (electrodeCount - 1) / 2;

  if (mode === "profiling") {
    return fullSurvey
      .filter((config) => config.level === maxLevel)
      .map((config, index) => ({
        ...config,
        id: `${config.id}-seq`,
        sequenceOrder: index,
      }));
  }

  for (let level = 1; level <= maxLevel; level += 1) {
    const levelConfigs = fullSurvey.filter((config) => config.level === level);
    if (!levelConfigs.length) {
      continue;
    }

    const chosen = levelConfigs.reduce((best, config) => {
      const bestDistance = Math.abs(best.pseudoX - centerTarget);
      const configDistance = Math.abs(config.pseudoX - centerTarget);
      if (configDistance !== bestDistance) {
        return configDistance < bestDistance ? config : best;
      }

      const bestCenter = Math.abs(((best.electrodes.A + best.electrodes.B) / 2) - centerTarget);
      const configCenter = Math.abs(((config.electrodes.A + config.electrodes.B) / 2) - centerTarget);
      return configCenter < bestCenter ? config : best;
    });

    sequence.push({
      ...chosen,
      id: `snd-${arrayType}-${level}`,
      sequence: "sounding",
    });
  }

  return sequence;
}

function findMatchingSurveyPoint(fullSurvey, activeConfig) {
  return fullSurvey.find((config) => {
    return ["A", "B", "M", "N"].every((key) => config.electrodes[key] === activeConfig.electrodes[key]);
  });
}

function formatElectrodeSet(config) {
  return `A${config.electrodes.A + 1}  M${config.electrodes.M + 1}  N${config.electrodes.N + 1}  B${config.electrodes.B + 1}`;
}

function renderSummary(activeConfig, surveyPoint, sequenceLength, fullSurveyLength) {
  if (state.walkthroughActive) {
    outputs.measurementSummary.innerHTML = `
      <div class="summary-title">${labelForArray(activeConfig.type)} full mapping</div>
      <div class="summary-grid">
        <div class="summary-item">
          <span class="summary-label">Mapping Step</span>
          <span class="summary-value">${state.walkthroughIndex + 1} / ${fullSurveyLength}</span>
        </div>
        <div class="summary-item">
          <span class="summary-label">Electrodes</span>
          <span class="summary-value">${formatElectrodeSet(activeConfig)}</span>
        </div>
        <div class="summary-item">
          <span class="summary-label">Pseudopoint</span>
          <span class="summary-value">x ${activeConfig.pseudoX.toFixed(1)}, z ${activeConfig.pseudoDepth.toFixed(2)}</span>
        </div>
      </div>
      <div class="summary-note">Each highlighted configuration adds one more point. A full pseudosection needs both spacing changes and lateral shifts.</div>
    `;
    return;
  }

  const note = state.sequenceMode === "profiling"
    ? "Profiling keeps the spacing fixed and moves this same geometry left to right."
    : surveyPoint
      ? "This sounding layout is also highlighted in the full pseudosection."
      : "This sounding step is shown as a special point even if it is not part of the full profile sweep.";

  outputs.measurementSummary.innerHTML = `
    <div class="summary-title">${labelForArray(activeConfig.type)} active measurement</div>
    <div class="summary-grid">
      <div class="summary-item">
        <span class="summary-label">Mode</span>
        <span class="summary-value">${state.sequenceMode}</span>
      </div>
      <div class="summary-item">
        <span class="summary-label">Sequence Step</span>
        <span class="summary-value">${state.sequenceIndex + 1} / ${sequenceLength}</span>
      </div>
      <div class="summary-item">
        <span class="summary-label">Electrodes</span>
        <span class="summary-value">${formatElectrodeSet(activeConfig)}</span>
      </div>
      <div class="summary-item">
        <span class="summary-label">Pseudopoint</span>
        <span class="summary-value">x ${activeConfig.pseudoX.toFixed(1)}, z ${activeConfig.pseudoDepth.toFixed(2)}</span>
      </div>
      <div class="summary-item">
        <span class="summary-label">Highlighted In Full Survey</span>
        <span class="summary-value">${surveyPoint ? "Yes" : "Special sounding point"}</span>
      </div>
    </div>
    <div class="summary-note">${note}</div>
  `;
}

function labelForArray(arrayType) {
  if (arrayType === "wenner") return "Wenner";
  if (arrayType === "dipole-dipole") return "Dipole-Dipole";
  return "Schlumberger";
}

function drawLineView(activeConfig) {
  const width = 960;
  const height = 280;
  lineSvg.innerHTML = "";

  const sky = createSvgElement("rect", { x: 0, y: 0, width, height, fill: "transparent" });
  const ground = createSvgElement("line", {
    x1: 60,
    y1: 150,
    x2: width - 50,
    y2: 150,
    stroke: "#6f604e",
    "stroke-width": 2,
  });

  lineSvg.append(sky, ground);

  const roleColors = {
    A: "#d94841",
    B: "#d94841",
    M: "#247ba0",
    N: "#247ba0",
  };

  for (let i = 0; i < state.electrodeCount; i += 1) {
    const x = toX(i, state.electrodeCount, width);
    const role = Object.entries(activeConfig.electrodes).find(([, index]) => index === i)?.[0];
    const circle = createSvgElement("circle", {
      cx: x,
      cy: 150,
      r: role ? 9 : 6,
      fill: role ? roleColors[role] : "#53463b",
      opacity: role ? 1 : 0.82,
    });
    const stem = createSvgElement("line", {
      x1: x,
      y1: 150,
      x2: x,
      y2: 168,
      stroke: role ? roleColors[role] : "#6d5c4d",
      "stroke-width": role ? 2.6 : 1.2,
    });
    const label = createSvgElement("text", {
      x,
      y: 192,
      "text-anchor": "middle",
      class: "electrode-label",
    }, `${i + 1}`);
    lineSvg.append(stem, circle, label);

    if (role) {
      const roleTag = createSvgElement("text", {
        x,
        y: 126,
        "text-anchor": "middle",
        class: "axis-label",
        fill: roleColors[role],
      }, role);
      lineSvg.append(roleTag);
    }
  }

  const { A, B, M, N } = activeConfig.electrodes;
  const points = [A, M, N, B].map((index) => ({ x: toX(index, state.electrodeCount, width), y: 150 }));

  const currentPath = createSvgElement("path", {
    d: `M ${points[0].x} ${points[0].y} Q ${(points[0].x + points[3].x) / 2} 72 ${points[3].x} ${points[3].y}`,
    fill: "none",
    stroke: "#d94841",
    "stroke-width": 3,
    "stroke-linecap": "round",
  });
  const potentialPath = createSvgElement("path", {
    d: `M ${points[1].x} ${points[1].y} Q ${(points[1].x + points[2].x) / 2} 98 ${points[2].x} ${points[2].y}`,
    fill: "none",
    stroke: "#247ba0",
    "stroke-width": 3,
    "stroke-linecap": "round",
  });
  const centroidX = toX(activeConfig.pseudoX, state.electrodeCount, width);
  const centroidY = 150 + activeConfig.pseudoDepth * 58;
  const anchorX = activeConfig.type === "dipole-dipole"
    ? (toX(activeConfig.electrodes.B, state.electrodeCount, width) + toX(activeConfig.electrodes.M, state.electrodeCount, width)) / 2
    : centroidX;
  const downLink = createSvgElement("line", {
    x1: anchorX,
    y1: 112,
    x2: centroidX,
    y2: centroidY,
    stroke: "rgba(201, 143, 45, 0.9)",
    "stroke-width": 2,
    "stroke-dasharray": "5 5",
  });
  const pseudoDot = createSvgElement("circle", {
    cx: centroidX,
    cy: centroidY,
    r: 9,
    fill: "#ffb000",
    stroke: "#7f4b00",
    "stroke-width": 2,
  });
  const annotation = createSvgElement("text", {
    x: centroidX + 12,
    y: centroidY - 10,
    class: "annotation",
  }, "active pseudopoint");
  const keyBox = createSvgElement("rect", {
    x: width - 250,
    y: 20,
    width: 190,
    height: 56,
    rx: 12,
    fill: "rgba(255, 252, 247, 0.84)",
    stroke: "rgba(108, 77, 50, 0.16)",
    "stroke-width": 1,
  });
  const keyCurrentLine = createSvgElement("line", {
    x1: width - 232,
    y1: 40,
    x2: width - 196,
    y2: 40,
    stroke: "#d94841",
    "stroke-width": 3,
    "stroke-linecap": "round",
  });
  const keyPotentialLine = createSvgElement("line", {
    x1: width - 232,
    y1: 60,
    x2: width - 196,
    y2: 60,
    stroke: "#247ba0",
    "stroke-width": 3,
    "stroke-linecap": "round",
  });
  const keyCurrentText = createSvgElement("text", {
    x: width - 186,
    y: 44,
    class: "annotation",
  }, "current path (I)");
  const keyPotentialText = createSvgElement("text", {
    x: width - 186,
    y: 64,
    class: "annotation",
  }, "potential path (V)");

  lineSvg.append(
    currentPath,
    potentialPath,
    downLink,
    pseudoDot,
    annotation,
    keyBox,
    keyCurrentLine,
    keyPotentialLine,
    keyCurrentText,
    keyPotentialText,
  );

  const profileNote = createSvgElement("text", {
    x: 64,
    y: 42,
    class: "annotation",
  }, state.sequenceMode === "profiling"
    ? "Profiling: same spacing, moved along the line."
    : activeConfig.type === "dipole-dipole"
      ? "Sounding: dipole-dipole pseudopoints can shift sideways as spacing grows."
      : "Sounding expands the geometry around a near-fixed center.");
  lineSvg.append(profileNote);
}

function drawPseudoSection(fullSurvey, displayConfig, sequenceConfig) {
  const width = 960;
  const height = 360;
  const margin = { top: 40, right: 44, bottom: 48, left: 70 };
  const xScale = (value) => margin.left + (value / (state.electrodeCount - 1)) * (width - margin.left - margin.right);
  const maxDepth = Math.max(...fullSurvey.map((config) => config.pseudoDepth), displayConfig.pseudoDepth) + 0.6;
  const depthScale = (value) => margin.top + (value / maxDepth) * (height - margin.top - margin.bottom);

  pseudoSvg.innerHTML = "";

  for (let electrode = 0; electrode < state.electrodeCount; electrode += 1) {
    const x = xScale(electrode);
    const line = createSvgElement("line", {
      x1: x,
      y1: margin.top - 12,
      x2: x,
      y2: height - margin.bottom + 10,
      stroke: "rgba(77, 60, 44, 0.08)",
      "stroke-width": 1,
    });
    pseudoSvg.append(line);
  }

  for (let row = 1; row <= Math.ceil(maxDepth * 2); row += 1) {
    const y = depthScale(row / 2);
    const line = createSvgElement("line", {
      x1: margin.left,
      y1: y,
      x2: width - margin.right,
      y2: y,
      stroke: "rgba(77, 60, 44, 0.12)",
      "stroke-width": 1,
      "stroke-dasharray": "5 7",
    });
    const label = createSvgElement("text", {
      x: 18,
      y: y + 4,
      class: "axis-label",
    }, `${(row / 2).toFixed(1)}`);
    pseudoSvg.append(line, label);
  }

  fullSurvey.forEach((config) => {
    const x = xScale(config.pseudoX);
    const y = depthScale(config.pseudoDepth);
    const active = ["A", "B", "M", "N"].every((key) => config.electrodes[key] === displayConfig.electrodes[key]);
    const revealed = !state.walkthroughActive || fullSurvey.findIndex((item) => item.id === config.id) <= state.walkthroughIndex;
    const point = createSvgElement("circle", {
      cx: x,
      cy: y,
      r: active ? 7.5 : 5,
      fill: active ? "#ffb000" : revealed ? "#7d8ea3" : "rgba(125, 142, 163, 0.18)",
      stroke: active ? "#7f4b00" : "transparent",
      "stroke-width": active ? 2 : 0,
      opacity: active ? 1 : revealed ? 0.9 : 1,
      cursor: "pointer",
    });
    point.addEventListener("mouseenter", () => {
      if (state.walkthroughActive) {
        return;
      }
      state.hoveredId = config.id;
      render();
    });
    point.addEventListener("mouseleave", () => {
      if (state.walkthroughActive) {
        return;
      }
      state.hoveredId = null;
      render();
    });
    pseudoSvg.append(point);
  });

  const displayInSurvey = findMatchingSurveyPoint(fullSurvey, displayConfig);
  const soundingMarker = createSvgElement("circle", {
    cx: xScale(displayConfig.pseudoX),
    cy: depthScale(displayConfig.pseudoDepth),
    r: displayInSurvey ? 0 : 8,
    fill: "#ffb000",
    stroke: "#7f4b00",
    "stroke-width": 2,
    opacity: displayInSurvey ? 0 : 1,
  });
  if (!displayInSurvey) {
    pseudoSvg.append(soundingMarker);
  }

  const axisBottom = createSvgElement("line", {
    x1: margin.left,
    y1: margin.top - 12,
    x2: width - margin.right,
    y2: margin.top - 12,
    stroke: "#6f604e",
    "stroke-width": 1.5,
  });
  pseudoSvg.append(axisBottom);

  const xLabel = createSvgElement("text", {
    x: width - margin.right,
    y: margin.top - 18,
    "text-anchor": "end",
    class: "axis-label",
  }, "electrode midpoint");
  const yLabel = createSvgElement("text", {
    x: 20,
    y: 24,
    class: "axis-label",
  }, "pseudo-depth");
  pseudoSvg.append(xLabel, yLabel);

  const hoveredConfig = fullSurvey.find((config) => config.id === state.hoveredId);
  const label = createSvgElement("text", {
    x: margin.left,
    y: height - 16,
    class: "annotation",
  }, `${labelForArray(displayConfig.type)} | ${displayConfig.family} | ${formatElectrodeSet(displayConfig)}${hoveredConfig ? " | hovered pseudopoint" : sequenceConfig !== displayConfig ? " | stepped survey point" : ""}`);
  pseudoSvg.append(label);
}

function updateControlLabels(sequenceLength, fullSurveyLength) {
  outputs.electrodeCountValue.textContent = `${state.electrodeCount} electrodes`;
  outputs.maxLevelValue.textContent = state.sequenceMode === "profiling"
    ? `profiling uses fixed level ${state.maxLevel}`
    : `sounding runs from level 1 to ${state.maxLevel}`;
  outputs.sequenceIndexValue.textContent = `${state.sequenceMode} sequence step ${state.sequenceIndex + 1} / ${sequenceLength}`;
  controls.walkthroughPosition.max = String(Math.max(fullSurveyLength - 1, 0));
  controls.walkthroughPosition.value = String(state.walkthroughIndex);
  outputs.walkthroughPositionValue.textContent = `mapping step ${state.walkthroughIndex + 1} / ${fullSurveyLength}`;
  walkthroughButton.textContent = state.walkthroughActive
    ? "Stop Full Pseudosection Mapping"
    : "Show Full Pseudosection Mapping";
  outputs.walkthroughHint.textContent = state.walkthroughActive
    ? "The replay is stepping through all valid measurements: both lateral shifts and spacing changes."
    : "Full pseudosection mapping combines both motions: the array shifts laterally and the spacing level changes, so the subsurface gets sampled across the whole triangular pseudosection.";
}

function render() {
  const fullSurvey = generateFullSurvey(state.arrayType, state.electrodeCount, state.maxLevel);
  const sequence = generateSequence(state.arrayType, state.sequenceMode, state.electrodeCount, state.maxLevel);

  if (!sequence.length) {
    return;
  }

  state.sequenceIndex = clamp(state.sequenceIndex, 0, sequence.length - 1);
  state.walkthroughIndex = clamp(state.walkthroughIndex, 0, fullSurvey.length - 1);
  controls.sequenceIndex.max = String(sequence.length - 1);
  controls.sequenceIndex.value = String(state.sequenceIndex);

  const activeConfig = state.walkthroughActive ? fullSurvey[state.walkthroughIndex] : sequence[state.sequenceIndex];
  const surveyPoint = findMatchingSurveyPoint(fullSurvey, activeConfig);
  const hoveredConfig = state.walkthroughActive ? null : fullSurvey.find((config) => config.id === state.hoveredId);
  const displayConfig = hoveredConfig || activeConfig;
  const displaySurveyPoint = findMatchingSurveyPoint(fullSurvey, displayConfig);

  outputs.arrayCaption.textContent = state.walkthroughActive
    ? `${labelForArray(state.arrayType)} array | full pseudosection mapping`
    : `${labelForArray(state.arrayType)} array | active ${state.sequenceMode} measurement`;
  updateControlLabels(sequence.length, fullSurvey.length);
  renderSummary(displayConfig, displaySurveyPoint || surveyPoint, sequence.length, fullSurvey.length);
  drawLineView(displayConfig);
  drawPseudoSection(fullSurvey, displayConfig, activeConfig);
}

Object.entries(controls).forEach(([key, input]) => {
  input.addEventListener("input", () => {
    state[key] = input.type === "checkbox"
      ? input.checked
      : input.type === "range"
        ? Number(input.value)
        : input.value;
    if (key === "walkthroughPosition") {
      state.walkthroughActive = true;
      state.walkthroughIndex = Number(input.value);
      state.autoPlay = false;
      syncAutoplay();
      render();
      return;
    }
    if (key !== "sequenceIndex" && key !== "playbackSpeed") {
      state.sequenceIndex = 0;
    }
    if (key !== "playbackSpeed") {
      state.walkthroughActive = false;
      state.walkthroughIndex = 0;
      state.autoPlay = false;
    }
    syncAutoplay();
    render();
  });
});

function syncAutoplay() {
  if (state.timer) {
    window.clearInterval(state.timer);
    state.timer = null;
  }

  if (!state.autoPlay || !state.walkthroughActive) {
    return;
  }

  state.timer = window.setInterval(() => {
    const fullSurvey = generateFullSurvey(state.arrayType, state.electrodeCount, state.maxLevel);
    state.walkthroughIndex = (state.walkthroughIndex + 1) % fullSurvey.length;
    render();
  }, 1200 / state.playbackSpeed);
}

walkthroughButton.addEventListener("click", () => {
  state.walkthroughActive = !state.walkthroughActive;
  state.hoveredId = null;
  state.autoPlay = state.walkthroughActive;
  if (state.walkthroughActive) {
    state.walkthroughIndex = 0;
  }
  syncAutoplay();
  render();
});

render();
