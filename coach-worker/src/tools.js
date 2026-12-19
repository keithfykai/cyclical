// Tool definitions sent to the model. The tools run in the visitor's browser (that is where the
// route builder, weather and facility data live); this Worker only checks that the model's calls
// name one of these tools.

const SPORTS = ["ride", "run", "swim", "brick", "strength", "rest"];
const INTENSITY = ["recovery", "easy", "steady", "tempo", "intervals", "long", "race_pace"];
const TIME_OF_DAY = ["early_morning", "morning", "evening", "any"];
/** Profile race types: triathlon, running, a cycling event, an open-water swim, or none. */
export const RACE_TYPES = ["sprint", "olympic", "70.3", "ironman", "5k", "10k", "half_marathon", "marathon", "ultra", "ride", "swim", "none"];
export const EXPERIENCE = ["first_triathlon", "some_races", "experienced"];

export const TOOLS = [
  {
    type: "function",
    function: {
      name: "get_app_context",
      description: "Today's date in Singapore, the activity selected in the app, the start, finish and home the athlete set, their ride speed and run pace, whether a week plan is saved, and the app's route limits.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "get_athlete_profile",
      description: "The athlete's saved profile: target race, its type, distance and date, weekly hours, current long ride and long run, swim level, rest and long days, and notes. Returns saved:false when nothing is saved yet.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "save_athlete_profile",
      description: "Save or update the athlete's profile in their browser. Send only the fields you learned; others are kept.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "First name the athlete goes by" },
          race_name: { type: "string", description: "The target event, e.g. \"IRONMAN 70.3 Bintan\" or \"Standard Chartered Singapore Marathon\"" },
          race_type: { type: "string", enum: RACE_TYPES, description: "Triathlon: sprint, olympic, 70.3, ironman. Running: 5k, 10k, half_marathon, marathon, ultra. ride: a cycling event (gran fondo, sportive, time trial). swim: an open-water swim. none: no race" },
          race_distance_km: { type: "number", minimum: 0.4, maximum: 400, description: "Race distance in km for ultra, cycling and swim events (e.g. 50, 160, 1.5); optional for other race types" },
          goal: { type: "string", description: "Race or training goal, e.g. \"Finish strong\", \"Sub 4-hour marathon\" or \"Sub 6 hours\"" },
          experience: { type: "string", enum: EXPERIENCE, description: "first_triathlon: first race of this kind (the race type above); some_races: a few races; experienced: many races" },
          methodology: { type: "string", enum: ["polarised", "classic", "maf", "time_crunched", "norwegian"], description: "Training methodology the athlete chose" },
          age: { type: "number", description: "Age in years (needed for the MAF heart-rate cap)" },
          ftp_w: { type: "number", description: "Cycling FTP in watts" },
          run_threshold_pace: { type: "string", description: "Run threshold pace per km, m:ss" },
          swim_css_per_100m: { type: "string", description: "Swim critical swim speed per 100 m, m:ss" },
          max_hr: { type: "number", description: "Maximum heart rate, bpm" },
          indoor_trainer: { type: "boolean", description: "Has an indoor bike trainer" },
          ride_setting: { type: "string", enum: ["outdoor", "indoor", ""], description: "Where they prefer to ride, only if they said so. Empty clears it (no preference)" },
          run_setting: { type: "string", enum: ["outdoor", "indoor", ""], description: "Where they prefer to run, only if they said so. Empty clears it (no preference)" },
          injuries: { type: "string", description: "Current or recurring injuries, briefly" },
          race_date: { type: "string", description: "YYYY-MM-DD, or empty if no race is booked" },
          race_course: { type: "string", maxLength: 400, description: "Course facts the athlete or race organiser gave (climbing, swim water and temperature, conditions). Never invent these" },
          race_bike_elevation_m: { type: "number", minimum: 0, maximum: 5000, description: "Total climbing on the race's bike course in metres, if known" },
          weekly_hours: { type: "number", description: "Hours per week available for training" },
          long_ride_km: { type: "number", description: "Longest recent ride in km (for cycling and triathlon goals)" },
          long_run_km: { type: "number", description: "Longest recent run in km" },
          swim_level: { type: "string", enum: ["beginner", "intermediate", "strong"], description: "Only needed for swim and triathlon goals" },
          rest_day: { type: "string", description: "Preferred rest day, e.g. Monday" },
          long_days: { type: "array", items: { type: "string" }, description: "Days that suit long sessions, e.g. [\"Saturday\", \"Sunday\"]" },
          notes: { type: "string", description: "Injuries, constraints or goals worth remembering, in one or two sentences" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_weather_outlook",
      description: "Singapore weather from NEA via data.gov.sg: the 4-day outlook (one line per day), the next 24 hours by period, and live lightning and rain near the athlete's start. There is no forecast beyond 4 days.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "find_facilities",
      description: "Nearest public swimming pools or ActiveSG gyms to the athlete's start (or home), with straight-line distance.",
      parameters: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["pool", "gym"] },
          limit: { type: "integer", minimum: 1, maximum: 5 },
        },
        required: ["kind"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "save_week_plan",
      description: "Show a 7-day training plan to the athlete as cards with Build buttons, and save it as the week it covers. A future week is stored alongside the current one and doesn't replace it. The app checks the week (rest day, long sessions, swims, bricks, hard days, hours against the season target and last week); if it returns saved:false, fix the issues and send the whole week again. Always deliver a plan with this tool, never only as text.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short title, e.g. \"Build week 3 of 12\"" },
          week_start: { type: "string", description: "YYYY-MM-DD of the first session day" },
          focus: { type: "string", description: "One sentence: what this week is for" },
          sessions: {
            type: "array",
            description: "One entry per day, in date order, 7 days. Use sport rest for rest days.",
            items: {
              type: "object",
              properties: {
                date: { type: "string", description: "YYYY-MM-DD" },
                sport: { type: "string", enum: SPORTS, description: "brick (ride then run) is for triathlon and duathlon goals" },
                title: { type: "string", description: "e.g. \"Long ride\", \"Track intervals\"" },
                time_of_day: { type: "string", enum: TIME_OF_DAY },
                duration_min: { type: "number" },
                intensity: { type: "string", enum: INTENSITY },
                distance_km: { type: "number", description: "Ride (3-200 km) or run (1-50 km) distance" },
                elevation_m: { type: "number", description: "Climbing target for rides, 0 for flat" },
                ride_km: { type: "number", description: "Brick: ride leg (up to 200 km)" },
                run_km: { type: "number", description: "Brick: run leg off the bike" },
                swim_m: { type: "number", description: "Swim distance in metres" },
                indoor_ride: { type: "boolean", description: "For every ride and brick: true when the ride is on an indoor trainer or gym bike, false when it's outdoors" },
                indoor_run: { type: "boolean", description: "For every run and brick: true when the run is on a treadmill, false when it's outdoors" },
                steps: {
                  type: "array", maxItems: 40,
                  description: "Required for every indoor ride (and a brick's indoor ride leg), in order, warm-up to cool-down; leave out otherwise. The app makes a Zwift workout file from them. They must add up to duration_min and match the details",
                  items: {
                    type: "object",
                    properties: {
                      minutes: { type: "number", description: "Length of the step, e.g. 8 or 0.5" },
                      power: { type: "number", description: "% of FTP, 30-200 (where a ramp starts)" },
                      power_to: { type: "number", description: "% of FTP where a ramp ends; only for warm-ups, cool-downs and ramps" },
                      repeat: { type: "integer", description: "Times to do the step, for intervals" },
                      rest_minutes: { type: "number", description: "Easy riding after each repeat" },
                      rest_power: { type: "number", description: "% of FTP for that easy riding, e.g. 55" },
                      cadence: { type: "number", description: "Target rpm, only when it matters" },
                    },
                    required: ["minutes", "power"],
                    additionalProperties: false,
                  },
                },
                details: { type: "string", description: "The session: structure, effort, fuelling or swim set, in 1-3 sentences" },
              },
              required: ["date", "sport", "title"],
              additionalProperties: false,
            },
          },
        },
        required: ["title", "week_start", "sessions"],
        additionalProperties: false,
      },
    },
  },
];

// Changing an existing plan: the same session shape as save_week_plan.
const SESSION_SCHEMA = TOOLS.find((t) => t.function.name === "save_week_plan").function.parameters.properties.sessions.items;

TOOLS.push(
  {
    type: "function",
    function: {
      name: "update_plan_sessions",
      description: "Suggest changes to specific days of the athlete's saved plan, e.g. after they say a session was too hard, they're tired or injured. The athlete sees them with Accept and Reject; the plan only changes if they accept. Each session you send replaces the plan's session on that date (or adds the date). Days you don't send stay as they are, including done ticks. Use sport rest to cancel a day.",
      parameters: {
        type: "object",
        properties: {
          reason: { type: "string", description: "One sentence the athlete sees, e.g. \"Eased the week for your sore Achilles\"" },
          sessions: { type: "array", items: SESSION_SCHEMA, minItems: 1, maxItems: 14 },
        },
        required: ["reason", "sessions"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "set_session_done",
      description: "Tick (or untick) a planned session as done, e.g. when the athlete shows a photo or tells you they completed it.",
      parameters: {
        type: "object",
        properties: {
          date: { type: "string", description: "YYYY-MM-DD of the planned session" },
          done: { type: "boolean" },
        },
        required: ["date", "done"],
        additionalProperties: false,
      },
    },
  },
  // Live session: the athlete is out on a route the app is following.
  {
    type: "function",
    function: {
      name: "get_live_route_status",
      description: "The live session, if the athlete is out on a route now: km done and to go, whether they're on the route, hazards on the next 5 km (lightning, heavy rain, flood alerts, reported obstacles, traffic incidents) with ids, and any reroute the app is already proposing. Place names and km only.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "propose_reroute",
      description: "Work out a new route around a hazard and show it to the athlete with Accept and Keep buttons. It replaces any proposal already showing. Nothing changes until the athlete taps Accept. Strategies: detour (go round a hazard at a spot; not for lightning), shorten (head straight to the finish), shelter (nearest bus stop to wait under; the right call for lightning), auto (the app picks by severity).",
      parameters: {
        type: "object",
        properties: {
          hazard_id: { type: "string", description: "An id from get_live_route_status hazards_ahead, or \"none\" to shorten without a hazard" },
          strategy: { type: "string", enum: ["auto", "detour", "shorten", "shelter"] },
          note: { type: "string", description: "One short sentence shown with the proposal, e.g. \"Storm cell over Bishan: shelter, then ride home the short way.\"" },
        },
        required: ["hazard_id", "strategy"],
        additionalProperties: false,
      },
    },
  },
);

// The season plan: phases, weekly hour targets and milestones from today to race day.
TOOLS.push({
  type: "function",
  function: {
    name: "save_season_plan",
    description: "Save the athlete's season plan (macrocycle) from today to race day and show it on their profile: phases with date ranges, weekly hour targets (per phase, and per week for recovery weeks and anything that differs), and key milestones. It replaces any saved season plan and doesn't change the weekly plans. Use it whenever the athlete asks about the whole season; never put a season into a week plan.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "e.g. \"Road to IRONMAN Hokkaido\"" },
        race_date: { type: "string", description: "YYYY-MM-DD" },
        phases: {
          type: "array", minItems: 1, maxItems: 12,
          description: "In date order, covering today to race day without overlaps",
          items: {
            type: "object",
            properties: {
              phase: { type: "string", enum: ["base", "build", "peak", "taper", "race_week"] },
              start: { type: "string", description: "YYYY-MM-DD" },
              end: { type: "string", description: "YYYY-MM-DD (inclusive)" },
              weekly_hours: { type: "number", minimum: 1, maximum: 40, description: "Typical weekly hours in this phase" },
              focus: { type: "string", description: "One short sentence: what this phase builds" },
            },
            required: ["phase", "start", "end"],
            additionalProperties: false,
          },
        },
        weeks: {
          type: "array", maxItems: 80,
          description: "Week targets: mark every 3rd or 4th week as a recovery week about 20-30% lighter, and any week whose hours differ from its phase",
          items: {
            type: "object",
            properties: {
              week_start: { type: "string", description: "YYYY-MM-DD" },
              hours: { type: "number", minimum: 0, maximum: 40 },
              recovery: { type: "boolean" },
              note: { type: "string", description: "e.g. \"Recovery week\" or \"FTP and CSS tests\"" },
            },
            required: ["week_start"],
            additionalProperties: false,
          },
        },
        milestones: {
          type: "array", maxItems: 40,
          description: "Key sessions with dates: the biggest long ride, run and swim targets, race-rehearsal days, fitness tests (every 6-8 weeks), open-water practice, tune-up races",
          items: {
            type: "object",
            properties: {
              date: { type: "string", description: "YYYY-MM-DD" },
              kind: { type: "string", enum: ["long_ride", "long_run", "long_swim", "brick", "rehearsal", "test", "open_water", "race", "other"] },
              title: { type: "string", description: "e.g. \"Longest ride: 180 km\"" },
              target: { type: "string", description: "e.g. \"6 h, race nutrition\"" },
            },
            required: ["date", "kind", "title"],
            additionalProperties: false,
          },
        },
        notes: { type: "string", description: "Anything else about the season, in one or two sentences" },
      },
      required: ["title", "phases"],
      additionalProperties: false,
    },
  },
});

export const TOOL_NAMES = new Set(TOOLS.map((t) => t.function.name));
