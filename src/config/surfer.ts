import { defineSection } from './schema';

/**
 * Surfer physics (spec §6). Board + surfer are one body; every value here is
 * per unit mass (accelerations, drag coefficients), so no mass appears in code.
 * Drag: a = −(k·|v| + b)·v, with k in 1/m (quadratic) and b in 1/s (linear).
 */

export const paddleConfig = defineSection(
  'paddle',
  'Surfer: paddling',
  {
    /** Speed gained per arm stroke (m/s), spread over the stroke's power phase. */
    strokeImpulse: 0.55,
    /** Power (underwater pull) phase of one stroke (s). */
    strokePower: 0.32,
    /** Time before the same arm can pull again (s). */
    strokeRecover: 0.55,
    /** Alternating strokes this close together (s) or closer keep full rhythm; slower ones lose efficiency. */
    rhythmInterval: 0.45,
    /** Thrust of a stroke with the same arm twice in a row (no alternation). */
    sameArmEfficiency: 0.5,
    /** Hold-to-paddle (W): strokes per second and efficiency (accessibility, spec §6.4). */
    autoCadence: 2.2,
    autoEfficiency: 0.75,
    /** Prone drag along the board. */
    proneDrag: 0.3,
    proneLinearDrag: 0.15,
    /** Drag across the board (rails + fins resist sideways slip). */
    lateralDrag: 3,
    lateralLinearDrag: 2.5,
    /** Above this speed through the water the prone board starts to plane (m/s)… */
    planeStart: 2.5,
    /** …and at this speed planing has cut drag by planeDragCut. */
    planeFull: 4.5,
    planeDragCut: 0.45,
    /** Turning toward the look direction (rad/s), prone and sitting (eggbeater kick). */
    proneTurnRate: 1.4,
    sitTurnRate: 2.4,
    /** Yaw kick of one stroke with one arm (rad/s): asymmetric strokes steer. */
    strokeYaw: 0.35,
    /** Drag multiplier while sitting (legs in the water). */
    sitDragScale: 3,
    /** Heave spring (rad/s) and damping ratio: how the floating body follows the surface. */
    heaveFreq: 3,
    heaveDamping: 0.8,
    /** How far the board bottom sits below the surface (m). */
    proneDraft: 0.04,
    sitDraft: 0.12,
    /** Nose-up board pitch while sitting (°). */
    sitPitch: 12,
    /** Surface-slope push on a floating body (1 = full Froude–Krylov). */
    slopeCoupling: 1,
    /** Whitewater grabs harder than green water: drag-to-flow multiplier at full foam. */
    foamGrip: 2.5,
    /** Duck dive: duration (s), max depth of the board (m), share of surface flow felt at depth. */
    duckTime: 1.2,
    duckDepth: 0.9,
    duckFlowCoupling: 0.2,
    /** Stamina (0–1): cost per stroke and per duck dive; recovery per second sitting / prone / riding. */
    strokeCost: 0.005,
    duckCost: 0.03,
    recoverSitting: 0.06,
    recoverProne: 0.025,
    recoverRiding: 0.015,
    /** Thrust at zero stamina (fraction of full). */
    lowStaminaThrust: 0.55,
  },
  {
    strokeImpulse: { type: 'number', min: 0.1, max: 2, step: 0.01, label: 'stroke impulse (m/s)' },
    strokePower: { type: 'number', min: 0.1, max: 0.8, step: 0.01, label: 'stroke power phase (s)' },
    strokeRecover: { type: 'number', min: 0.2, max: 1.5, step: 0.01, label: 'stroke recover (s)' },
    rhythmInterval: { type: 'number', min: 0.15, max: 1.5, step: 0.01, label: 'rhythm interval (s)' },
    sameArmEfficiency: { type: 'number', min: 0, max: 1, step: 0.05, label: 'same-arm efficiency' },
    autoCadence: { type: 'number', min: 0.5, max: 4, step: 0.1, label: 'auto-paddle strokes/s' },
    autoEfficiency: { type: 'number', min: 0.2, max: 1, step: 0.05, label: 'auto-paddle efficiency' },
    proneDrag: { type: 'number', min: 0.02, max: 2, step: 0.01, label: 'prone drag k (1/m)' },
    proneLinearDrag: { type: 'number', min: 0, max: 2, step: 0.01, label: 'prone drag b (1/s)' },
    lateralDrag: { type: 'number', min: 0.1, max: 10, step: 0.1, label: 'lateral drag k (1/m)' },
    lateralLinearDrag: { type: 'number', min: 0, max: 10, step: 0.1, label: 'lateral drag b (1/s)' },
    planeStart: { type: 'number', min: 0.5, max: 6, step: 0.1, label: 'plane start (m/s)' },
    planeFull: { type: 'number', min: 1, max: 10, step: 0.1, label: 'plane full (m/s)' },
    planeDragCut: { type: 'number', min: 0, max: 0.9, step: 0.05, label: 'planing drag cut' },
    proneTurnRate: { type: 'number', min: 0.2, max: 4, step: 0.05, label: 'prone turn rate (rad/s)' },
    sitTurnRate: { type: 'number', min: 0.2, max: 5, step: 0.05, label: 'sitting turn rate (rad/s)' },
    strokeYaw: { type: 'number', min: 0, max: 1.5, step: 0.01, label: 'one-arm stroke yaw (rad/s)' },
    sitDragScale: { type: 'number', min: 1, max: 8, step: 0.1, label: 'sitting drag ×' },
    heaveFreq: { type: 'number', min: 0.5, max: 10, step: 0.1, label: 'heave spring (rad/s)' },
    heaveDamping: { type: 'number', min: 0.1, max: 2, step: 0.05, label: 'heave damping ratio' },
    proneDraft: { type: 'number', min: 0, max: 0.3, step: 0.005, label: 'prone draft (m)' },
    sitDraft: { type: 'number', min: 0, max: 0.4, step: 0.005, label: 'sitting draft (m)' },
    sitPitch: { type: 'number', min: 0, max: 30, step: 0.5, label: 'sitting nose-up (°)' },
    slopeCoupling: { type: 'number', min: 0, max: 1.5, step: 0.05, label: 'slope push' },
    foamGrip: { type: 'number', min: 1, max: 6, step: 0.1, label: 'whitewater grip ×' },
    duckTime: { type: 'number', min: 0.4, max: 3, step: 0.05, label: 'duck dive time (s)' },
    duckDepth: { type: 'number', min: 0.2, max: 2, step: 0.05, label: 'duck dive depth (m)' },
    duckFlowCoupling: { type: 'number', min: 0, max: 1, step: 0.05, label: 'duck dive flow felt' },
    strokeCost: { type: 'number', min: 0, max: 0.05, step: 0.001, label: 'stamina per stroke' },
    duckCost: { type: 'number', min: 0, max: 0.2, step: 0.005, label: 'stamina per duck dive' },
    recoverSitting: { type: 'number', min: 0, max: 0.5, step: 0.005, label: 'recover sitting (/s)' },
    recoverProne: { type: 'number', min: 0, max: 0.5, step: 0.005, label: 'recover prone (/s)' },
    recoverRiding: { type: 'number', min: 0, max: 0.5, step: 0.005, label: 'recover riding (/s)' },
    lowStaminaThrust: { type: 'number', min: 0.1, max: 1, step: 0.05, label: 'thrust at 0 stamina' },
  },
);

export const catchConfig = defineSection(
  'catch',
  'Surfer: catching & pop-up',
  {
    /** Gliding = board speed along the wave ≥ this × crest speed, on the front face. */
    glideRatio: 0.8,
    /** Minimum front-face slope (rise/run) under the board to count as on the face. */
    minFaceSlope: 0.12,
    /** Board heading must point this much shoreward (cos of angle to the wave direction). */
    minShoreward: 0.3,
    /** Glide lost for this long (s) = the wave passed under you. */
    glideLossTime: 0.3,
    /**
     * Pop-up difficulty (spec §15 settings): forgiving = Space pressed a moment
     * early is held until the glide starts, a wider window, and the board
     * angles down the line by itself if you stand up pointed straight at the
     * beach. pro = strict timing, window × proWindowScale, no auto-angle.
     */
    assist: 'forgiving',
    /** Clean pop-up window after the glide starts (s). Wider = easier (spec §6.5). */
    popupWindow: 1.6,
    proWindowScale: 0.6,
    /** Forgiving: an early Space waits this long (s) for the glide before it counts as early. */
    popupBuffer: 0.8,
    /** Forgiving: stand up within this of straight in (°) and the board angles this much toward the peel. */
    autoAngle: 35,
    /** …easing out over this long after you're up (s). */
    autoAngleTime: 1.2,
    /** Late (after the window) on a face steeper than this (°): popping up, or staying down, pearls. */
    pearlAngle: 40,
    /** Nose this far down (°) pearls at any time, window or not. */
    pronePearlAngle: 55,
    /** Pop-up duration (s) at full stamina; ×(1 + popupFatigue) at zero. */
    popupTime: 0.55,
    popupFatigue: 0.6,
    /** Pressing too early: paddling locked for this long (s) while you settle back down. */
    earlyLockout: 0.6,
    /** Forgiveness: extra paddle thrust on a face (m/s² per unit of face slope, while paddling). */
    catchAssist: 1.5,
    /** Feedback without meters: FOV push (°) at full glide. */
    fovPush: 4,
  },
  {
    glideRatio: { type: 'number', min: 0.3, max: 1.2, step: 0.01, label: 'glide speed ratio' },
    minFaceSlope: { type: 'number', min: 0, max: 0.6, step: 0.01, label: 'min face slope' },
    minShoreward: { type: 'number', min: -1, max: 1, step: 0.05, label: 'min shoreward heading' },
    glideLossTime: { type: 'number', min: 0.05, max: 2, step: 0.05, label: 'glide loss time (s)' },
    assist: { type: 'options', options: ['forgiving', 'pro'], label: 'pop-up difficulty' },
    popupWindow: { type: 'number', min: 0.1, max: 3, step: 0.05, label: 'pop-up window (s)' },
    proWindowScale: { type: 'number', min: 0.2, max: 1, step: 0.05, label: 'pro window ×' },
    popupBuffer: { type: 'number', min: 0, max: 2, step: 0.05, label: 'early-press buffer (s)' },
    autoAngle: { type: 'number', min: 0, max: 70, step: 1, label: 'auto-angle (°)' },
    autoAngleTime: { type: 'number', min: 0, max: 4, step: 0.1, label: 'auto-angle ease-out (s)' },
    pearlAngle: { type: 'number', min: 10, max: 70, step: 1, label: 'late pearl angle (°)' },
    pronePearlAngle: { type: 'number', min: 20, max: 85, step: 1, label: 'always-pearl angle (°)' },
    popupTime: { type: 'number', min: 0.15, max: 2, step: 0.05, label: 'pop-up time (s)' },
    popupFatigue: { type: 'number', min: 0, max: 2, step: 0.05, label: 'pop-up fatigue ×' },
    earlyLockout: { type: 'number', min: 0, max: 2, step: 0.05, label: 'early press lockout (s)' },
    catchAssist: { type: 'number', min: 0, max: 6, step: 0.1, label: 'catch assist (m/s²)' },
    fovPush: { type: 'number', min: 0, max: 15, step: 0.5, label: 'glide FOV push (°)' },
  },
);

export const rideConfig = defineSection(
  'ride',
  'Surfer: riding',
  {
    /** Planing drag along the board. */
    rideDrag: 0.012,
    rideLinearDrag: 0.03,
    /** Drag multipliers for weight on the front foot (trim, speed) and back foot (stall). */
    frontFootDrag: 0.85,
    backFootDrag: 1.8,
    /** Rail + fin grip across the board: drag, and the most sideways acceleration it can hold (m/s²) before sliding. */
    railDrag: 6,
    railLinearDrag: 8,
    gripBase: 9,
    /** Extra grip at full lean (rail buried). */
    gripLean: 12,
    /** Sideways acceleration available for turning (m/s²), plain and at full lean; turn rate = this / speed. */
    turnAccel: 4,
    turnAccelLean: 12,
    /** Back foot: tighter pivot turns (×). Front foot: wider (×). */
    backFootTurn: 1.6,
    frontFootTurn: 0.8,
    /** Lowest turn rate at walking speed (rad/s). */
    minTurnRate: 0.8,
    /** Turn rate per radian of heading error (1/s) and how fast yaw rate follows it (1/s). */
    steerGain: 4,
    yawResponse: 10,
    /** Keyboard steering: A/D also swing the look/steer direction at this rate (rad/s). */
    keyTurnRate: 1.3,
    /** Face steeper than this (°) where the wave is pitching = thrown by the lip. */
    maxFaceAngle: 70,
    /** Ride is over when off the wave (flat, not carried) and slower than this (m/s) for endTime (s): the board stops planing. */
    endSpeed: 2.5,
    endTime: 1,
    /** Kick out: time to drop over the back (s). */
    kickOutTime: 0.8,
    /** Visual: board roll into turns (× the physical bank angle). */
    bankVisual: 0.8,
    stance: 'regular',
    /**
     * Rail assist (spec §15 difficulty). forgiving: the tail lets go into a
     * controlled skid that bleeds speed and re-grips by itself past
     * forgivingMaxSlip. pro: no re-grip; a skid held past spinOutSlip for
     * spinOutTime spins you out (wipeout).
     */
    railAssist: 'forgiving',
    /** Sliding grip as a share of holding grip (× the fins' release): lower = the tail breaks away more easily. */
    slideGrip: 0.75,
    /** Extra drag along the board while skidding, × sin(slip angle): the tail scrubbing sideways. */
    skidDrag: 0.9,
    /** Forgiving: the tail re-grips at this slip angle (°). */
    forgivingMaxSlip: 32,
    /** Pro: a slip angle past this (°) held for spinOutTime (s) is a spin-out. */
    spinOutSlip: 58,
    spinOutTime: 0.3,
    /**
     * Pumping (Shift): hold to compress, release to extend. Extending while
     * the board is descending the face drives it forward; extending while
     * climbing costs speed. Thrust = pumpGain × extend rate × descent (sin of the descent angle).
     */
    pumpGain: 3.2,
    /** Compress / extend rates (1/s) and how deep a compression goes (crouch). */
    pumpCompressRate: 6,
    pumpExtendRate: 9,
    pumpDepth: 0.45,
    /** Stamina per full extension. */
    pumpCost: 0.01,
    /** Hand drag (C): extra drag (1/s) with the hand in the face, and turn tightening (×). */
    handDragDrag: 0.45,
    handDragTurn: 1.35,
    /** Grab rail (Q/E): grip ×, turn × (steadier, less pivot), and crouch. */
    grabRailGrip: 1.3,
    grabRailTurn: 0.75,
    grabRailCrouch: 0.85,
    /** Barrel: the lip curtain may brush your head this long (s) before it takes you; grabbing the rail stretches it (×). */
    lipGrace: 0.08,
    grabRailLipGrace: 3,
  },
  {
    rideDrag: { type: 'number', min: 0.001, max: 0.2, step: 0.001, label: 'ride drag k (1/m)' },
    rideLinearDrag: { type: 'number', min: 0, max: 1, step: 0.01, label: 'ride drag b (1/s)' },
    frontFootDrag: { type: 'number', min: 0.3, max: 1.5, step: 0.01, label: 'front-foot drag ×' },
    backFootDrag: { type: 'number', min: 1, max: 5, step: 0.05, label: 'back-foot drag ×' },
    railDrag: { type: 'number', min: 0.5, max: 20, step: 0.1, label: 'rail drag k (1/m)' },
    railLinearDrag: { type: 'number', min: 0, max: 30, step: 0.5, label: 'rail drag b (1/s)' },
    gripBase: { type: 'number', min: 1, max: 30, step: 0.5, label: 'grip (m/s²)' },
    gripLean: { type: 'number', min: 0, max: 40, step: 0.5, label: 'grip at full lean (+m/s²)' },
    turnAccel: { type: 'number', min: 0.5, max: 20, step: 0.1, label: 'turn accel (m/s²)' },
    turnAccelLean: { type: 'number', min: 0, max: 40, step: 0.5, label: 'turn accel full lean (m/s²)' },
    backFootTurn: { type: 'number', min: 1, max: 4, step: 0.05, label: 'back-foot turn ×' },
    frontFootTurn: { type: 'number', min: 0.3, max: 1, step: 0.05, label: 'front-foot turn ×' },
    minTurnRate: { type: 'number', min: 0, max: 3, step: 0.05, label: 'min turn rate (rad/s)' },
    steerGain: { type: 'number', min: 0.5, max: 15, step: 0.1, label: 'steer gain (1/s)' },
    yawResponse: { type: 'number', min: 1, max: 40, step: 0.5, label: 'yaw response (1/s)' },
    keyTurnRate: { type: 'number', min: 0, max: 4, step: 0.05, label: 'A/D steer rate (rad/s)' },
    maxFaceAngle: { type: 'number', min: 40, max: 89, step: 1, label: 'max face angle (°)' },
    endSpeed: { type: 'number', min: 0, max: 5, step: 0.1, label: 'ride end speed (m/s)' },
    endTime: { type: 'number', min: 0.1, max: 5, step: 0.1, label: 'ride end time (s)' },
    kickOutTime: { type: 'number', min: 0.2, max: 2, step: 0.05, label: 'kick out time (s)' },
    bankVisual: { type: 'number', min: 0, max: 2, step: 0.05, label: 'visual bank ×' },
    stance: { type: 'options', options: ['regular', 'goofy'], label: 'stance' },
    railAssist: { type: 'options', options: ['forgiving', 'pro'], label: 'rail assist' },
    slideGrip: { type: 'number', min: 0.2, max: 1, step: 0.01, label: 'sliding grip ×' },
    skidDrag: { type: 'number', min: 0, max: 4, step: 0.05, label: 'skid drag (1/m)' },
    forgivingMaxSlip: { type: 'number', min: 5, max: 80, step: 1, label: 'forgiving re-grip slip (°)' },
    spinOutSlip: { type: 'number', min: 20, max: 120, step: 1, label: 'pro spin-out slip (°)' },
    spinOutTime: { type: 'number', min: 0, max: 2, step: 0.05, label: 'pro spin-out time (s)' },
    pumpGain: { type: 'number', min: 0, max: 15, step: 0.1, label: 'pump gain (m/s²)' },
    pumpCompressRate: { type: 'number', min: 1, max: 20, step: 0.5, label: 'pump compress rate (1/s)' },
    pumpExtendRate: { type: 'number', min: 1, max: 25, step: 0.5, label: 'pump extend rate (1/s)' },
    pumpDepth: { type: 'number', min: 0, max: 0.65, step: 0.01, label: 'pump depth (crouch)' },
    pumpCost: { type: 'number', min: 0, max: 0.1, step: 0.001, label: 'pump stamina cost' },
    handDragDrag: { type: 'number', min: 0, max: 3, step: 0.05, label: 'hand drag (1/s)' },
    handDragTurn: { type: 'number', min: 1, max: 3, step: 0.05, label: 'hand drag turn ×' },
    grabRailGrip: { type: 'number', min: 1, max: 3, step: 0.05, label: 'grab rail grip ×' },
    grabRailTurn: { type: 'number', min: 0.3, max: 1, step: 0.05, label: 'grab rail turn ×' },
    grabRailCrouch: { type: 'number', min: 0, max: 1, step: 0.05, label: 'grab rail crouch' },
    lipGrace: { type: 'number', min: 0, max: 0.5, step: 0.01, label: 'lip grace (s)' },
    grabRailLipGrace: { type: 'number', min: 1, max: 6, step: 0.1, label: 'grab rail lip grace ×' },
  },
);

/**
 * Fin setups (spec §6.2). grip × holding grip; release × sliding grip (lower =
 * the tail lets go more readily); pivot × turn rate; drag × planing drag.
 * Thruster is the all-round reference. Twin: loose and fast, slides early.
 * Quad: drive and hold, a little stiffer to pivot. Single: smooth, long arcs.
 */
export const FIN_SETUPS = {
  thruster: { grip: 1, release: 1, pivot: 1, drag: 1 },
  quad: { grip: 1.1, release: 1.05, pivot: 0.9, drag: 0.94 },
  twin: { grip: 0.82, release: 0.85, pivot: 1.25, drag: 0.92 },
  single: { grip: 1.05, release: 0.95, pivot: 0.65, drag: 1.02 },
} as const;
export type FinSetup = keyof typeof FIN_SETUPS;

export const wipeoutConfig = defineSection(
  'wipeout',
  'Surfer: wipeout',
  {
    /** Hold-down: base time plus time per metre of wave crest height (s). */
    holdDownBase: 1.5,
    holdDownPerMetre: 1.4,
    /** How deep the whitewater holds you (m). */
    holdDepth: 1.6,
    /** Share of the surface flow that carries you while held down. */
    flowCoupling: 0.6,
    /** Swim-up speed (m/s) and the time to pull the board back in at the surface (s). */
    riseSpeed: 1.1,
    recoverTime: 0.9,
    /** Tumble rotation rate (rad/s), scaled by the comfort roll setting. */
    tumbleRate: 5,
    /** Stamina drained per second of hold-down. */
    holdDownDrain: 0.06,
    /** Leash length (m): how far the board can drift from you. */
    leashLength: 1.8,
  },
  {
    holdDownBase: { type: 'number', min: 0, max: 10, step: 0.1, label: 'hold-down base (s)' },
    holdDownPerMetre: { type: 'number', min: 0, max: 10, step: 0.1, label: 'hold-down per m (s)' },
    holdDepth: { type: 'number', min: 0.3, max: 5, step: 0.1, label: 'hold-down depth (m)' },
    flowCoupling: { type: 'number', min: 0, max: 1.5, step: 0.05, label: 'flow carry' },
    riseSpeed: { type: 'number', min: 0.2, max: 4, step: 0.05, label: 'swim-up speed (m/s)' },
    recoverTime: { type: 'number', min: 0.1, max: 3, step: 0.05, label: 'recover time (s)' },
    tumbleRate: { type: 'number', min: 0, max: 15, step: 0.5, label: 'tumble rate (rad/s)' },
    holdDownDrain: { type: 'number', min: 0, max: 0.5, step: 0.005, label: 'stamina drain (/s)' },
    leashLength: { type: 'number', min: 0.5, max: 4, step: 0.05, label: 'leash (m)' },
  },
);

export const boardConfig = defineSection(
  'board',
  'Board',
  {
    lengthFt: 6,
    widthIn: 19.25,
    thicknessIn: 2.44,
    /** Nose / tail lift above the flat middle of the bottom (m). */
    noseRocker: 0.11,
    tailRocker: 0.045,
    /** Fin setup: thruster / quad / twin / single (see FIN_SETUPS). */
    fins: 'thruster',
    deckColor: '#f3efe6',
    railColor: '#d9d2c3',
    finColor: '#23262d',
    wetsuitColor: '#16181c',
    skinColor: '#c99877',
  },
  {
    lengthFt: { type: 'number', min: 5, max: 7, step: 0.05, label: 'length (ft)' },
    widthIn: { type: 'number', min: 17, max: 22, step: 0.05, label: 'width (in)' },
    thicknessIn: { type: 'number', min: 2, max: 3.2, step: 0.01, label: 'thickness (in)' },
    noseRocker: { type: 'number', min: 0, max: 0.25, step: 0.005, label: 'nose rocker (m)' },
    tailRocker: { type: 'number', min: 0, max: 0.12, step: 0.005, label: 'tail rocker (m)' },
    fins: { type: 'options', options: ['thruster', 'quad', 'twin', 'single'], label: 'fins' },
    deckColor: { type: 'color', label: 'deck colour' },
    railColor: { type: 'color', label: 'rail colour' },
    finColor: { type: 'color', label: 'fin colour' },
    wetsuitColor: { type: 'color', label: 'wetsuit colour' },
    skinColor: { type: 'color', label: 'skin colour' },
  },
);
