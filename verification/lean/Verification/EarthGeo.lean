/-
Model of the angles in viz-rs/src/geo.rs, in whole quarter-degrees (1440 = a full turn), so the
arithmetic is exact. On Earth's sphere a place at longitude `lon` sits at angle lon + 180°
(`geo_local`); `earth_turn lon` is −90° − lon; the station is at +90° (+y).
P-EARTH-01: the turn for Genesis's longitude puts exactly that longitude beneath it, and no other.
P-EARTH-03 (longitude part): the sun is over 0° at 12:00 UTC and moves 15° west an hour.
The sun's latitude (a cosine) is checked by the property tests only. Nothing is bounded.
-/
namespace EarthGeo

def full : Int := 1440            -- 360°
def up : Int := 360               -- +y, where the station is (90°)

def placeAngle (lon : Int) : Int := lon + 720         -- lon + 180°
def turn (lon : Int) : Int := -360 - lon              -- −90° − lon

/-- P-EARTH-01: the chosen longitude is straight beneath the station. -/
theorem beneath (lon : Int) : (placeAngle lon + turn lon) % full = up := by
  unfold placeAngle turn full up; omega

/-- P-EARTH-01: only that longitude (up to whole turns) is beneath it. -/
theorem only_beneath (lon l : Int) (h : (placeAngle l + turn lon) % full = up) : (l - lon) % full = 0 := by
  unfold placeAngle turn full up at h; unfold full; omega

/-- P-EARTH-02 (angle part): reading a place's longitude back from its angle (`geo_of_local`: angle
− 180°, into (−180°, 180°]) gives the longitude it was placed at. -/
def lonOfAngle (a : Int) : Int := (a - 720 + 719) % full - 719

theorem round_trip (lon : Int) (h1 : -720 < lon) (h2 : lon ≤ 720) : lonOfAngle (placeAngle lon) = lon := by
  unfold lonOfAngle placeAngle full; omega

theorem round_trip_turns (lon k : Int) (h1 : -720 < lon) (h2 : lon ≤ 720) :
    lonOfAngle (placeAngle lon + k * full) = lon := by
  unfold lonOfAngle placeAngle full; omega

/-- Genesis: 98° W = −392 quarter-degrees. -/
def genesisLon : Int := -392
theorem genesis_beneath : (placeAngle genesisLon + turn genesisLon) % full = up := beneath genesisLon

/-- The sun's longitude at minute `m` of the UTC day (quarter-degrees): 180° − m/4°, i.e. 720 − m. -/
def sunLon (m : Int) : Int := 720 - m

theorem sun_noon : sunLon 720 = 0 := by simp [sunLon]

/-- P-EARTH-03: an hour later the sun is 15° (60 quarter-degrees) further west. -/
theorem sun_hour (m : Int) : sunLon (m + 60) = sunLon m - 60 := by
  simp [sunLon]; omega

/-- …and after a whole day it is back where it was (mod a full turn). -/
theorem sun_day (m : Int) : (sunLon (m + 1440)) % full = (sunLon m) % full := by
  simp [sunLon, full]; omega

end EarthGeo

#print axioms EarthGeo.beneath
#print axioms EarthGeo.only_beneath
#print axioms EarthGeo.genesis_beneath
#print axioms EarthGeo.sun_noon
#print axioms EarthGeo.sun_hour
#print axioms EarthGeo.sun_day
#print axioms EarthGeo.round_trip
#print axioms EarthGeo.round_trip_turns
