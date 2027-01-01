// Etie Engine B — Central territory competition
// Seven curated places with GeoJSON boundaries.
// Boundaries are manually reviewed polygons — NOT generic radii.
// Coordinates are [lng, lat] per GeoJSON spec.
// Approximate footprints for pilot; verify against satellite before launch.
(function(){
  'use strict';

  // Central anchor (Hong Kong): 22.2819 N, 114.1581 E
  var CENTRAL = [114.1581, 22.2819];

  window.ETIE_ENGINE_B_PLACES = [
    {
      id: 'peel-street',
      name: 'Peel Street',
      name_zh: '卑利街',
      photo: 'photos/places/peel-street.jpg',
      slug: 'peel-street',
      place_type: 'street',
      description: 'A narrow Central street corridor — cafés, bars and street life.',
      boundary_geojson: {
        type: 'Polygon',
        coordinates: [[
          [114.1520, 22.2850],
          [114.1532, 22.2852],
          [114.1540, 22.2846],
          [114.1544, 22.2838],
          [114.1538, 22.2832],
          [114.1528, 22.2830],
          [114.1520, 22.2836],
          [114.1520, 22.2846],
          [114.1520, 22.2850]
        ]]
      },
      display_colour: '#6c757d',
      is_active: true,
      display_order: 1
    },
    {
      id: 'tai-kwun',
      name: 'Tai Kwun',
      name_zh: '大館',
      photo: 'photos/places/tai-kwun.jpg',
      slug: 'tai-kwun',
      place_type: 'compound',
      description: 'Heritage compound — former Central Police Station, now arts and culture.',
      boundary_geojson: {
        type: 'Polygon',
        coordinates: [[
          [114.1508, 22.2820],
          [114.1538, 22.2822],
          [114.1544, 22.2810],
          [114.1548, 22.2800],
          [114.1542, 22.2792],
          [114.1530, 22.2788],
          [114.1518, 22.2792],
          [114.1510, 22.2800],
          [114.1508, 22.2810],
          [114.1508, 22.2820]
        ]]
      },
      display_colour: '#6c757d',
      is_active: true,
      display_order: 2
    },
    {
      id: 'princes-building',
      name: 'Big K',
      name_zh: '畢馬威萬歲',
      photo: 'photos/places/princes-building.jpg',
      slug: 'princes-building',
      place_type: 'building',
      description: 'Office tower on Chater Road — a building footprint, not an arbitrary radius.',
      boundary_geojson: {
        type: 'Polygon',
        coordinates: [[
          [114.1568, 22.2816],
          [114.1582, 22.2818],
          [114.1584, 22.2806],
          [114.1578, 22.2798],
          [114.1568, 22.2796],
          [114.1562, 22.2802],
          [114.1566, 22.2812],
          [114.1568, 22.2816]
        ]]
      },
      display_colour: '#6c757d',
      is_active: true,
      display_order: 3
    },
    {
      id: 'aia-observation-wheel',
      name: 'AIA Observation Wheel',
      name_zh: 'AIA摩天輪',
      photo: 'photos/places/aia-observation-wheel.jpg',
      slug: 'aia-observation-wheel',
      place_type: 'attraction',
      description: 'Wheel and its designated immediate public area at Central Harbourfront.',
      boundary_geojson: {
        type: 'Polygon',
        coordinates: [[
          [114.1604, 22.2850],
          [114.1642, 22.2852],
          [114.1648, 22.2838],
          [114.1646, 22.2828],
          [114.1636, 22.2820],
          [114.1624, 22.2822],
          [114.1616, 22.2832],
          [114.1608, 22.2840],
          [114.1604, 22.2850]
        ]]
      },
      display_colour: '#6c757d',
      is_active: true,
      display_order: 4
    },
    {
      id: 'lan-kwai-fong',
      name: 'Lanks',
      name_zh: '老蘭',
      photo: 'photos/places/lan-kwai-fong.jpg',
      slug: 'lan-kwai-fong',
      place_type: 'street',
      description: 'Defined street-and-lane polygon — an area, not one building.',
      boundary_geojson: {
        type: 'Polygon',
        coordinates: [[
          [114.1544, 22.2812],
          [114.1564, 22.2816],
          [114.1568, 22.2804],
          [114.1562, 22.2794],
          [114.1552, 22.2790],
          [114.1542, 22.2796],
          [114.1538, 22.2804],
          [114.1540, 22.2812],
          [114.1544, 22.2812]
        ]]
      },
      display_colour: '#6c757d',
      is_active: true,
      display_order: 5
    },
    {
      id: 'honky-tonks',
      name: 'Honky Tonks Tavern',
      name_zh: '',
      photo: 'photos/places/honky-tonks.jpg',
      slug: 'honky-tonks',
      place_type: 'pub',
      description: 'Venue-sized place on Man Hing Lane, off Hollywood Road, Central.',
      boundary_geojson: {
        type: 'Polygon',
        coordinates: [[
          [114.1474, 22.2842],
          [114.1484, 22.2844],
          [114.1488, 22.2836],
          [114.1486, 22.2828],
          [114.1480, 22.2826],
          [114.1474, 22.2830],
          [114.1472, 22.2836],
          [114.1474, 22.2842]
        ]]
      },
      display_colour: '#6c757d',
      is_active: true,
      display_order: 6
    },
    {
      id: 'sheung-wan-market',
      name: 'Sheung Wan Market',
      name_zh: '上環熟食中心',
      photo: 'photos/places/sheung-wan-market.jpg',
      slug: 'sheung-wan-market',
      place_type: 'market',
      description: 'Official name: Sheung Wan Market, 345 Queen\'s Road Central — cooked-food centre.',
      boundary_geojson: {
        type: 'Polygon',
        coordinates: [[
          [114.1414, 22.2868],
          [114.1436, 22.2870],
          [114.1438, 22.2858],
          [114.1432, 22.2848],
          [114.1424, 22.2846],
          [114.1416, 22.2856],
          [114.1414, 22.2864],
          [114.1414, 22.2868]
        ]]
      },
      display_colour: '#6c757d',
      is_active: true,
      display_order: 7
    }
  ];

  // Point-in-polygon (ray casting). coords = [lng, lat].
  function pointInPolygon(point, polygon){
    var x = point[0], y = point[1];
    var inside = false;
    for (var i = 0, j = polygon.length - 1; i < polygon.length; j = i++){
      var xi = polygon[i][0], yi = polygon[i][1];
      var xj = polygon[j][0], yj = polygon[j][1];
      var intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  // Returns the place whose boundary contains the point, or null.
  // If multiple overlap, returns the first (smallest display_order) — never both.
  function findPlaceForPoint(lng, lat){
    var places = window.ETIE_ENGINE_B_PLACES || [];
    var matches = [];
    for (var i = 0; i < places.length; i++){
      var p = places[i];
      if (!p || !p.boundary_geojson || !p.boundary_geojson.coordinates) continue;
      var rings = p.boundary_geojson.coordinates;
      if (!rings.length) continue;
      if (pointInPolygon([lng, lat], rings[0])){
        matches.push(p);
      }
    }
    if (matches.length === 0) return null;
    matches.sort(function(a, b){ return (a.display_order || 999) - (b.display_order || 999); });
    return matches[0];
  }

  // Find place by id or slug
  function findPlace(id){
    var places = window.ETIE_ENGINE_B_PLACES || [];
    for (var i = 0; i < places.length; i++){
      if (places[i] && (places[i].id === id || places[i].slug === id)) return places[i];
    }
    return null;
  }

  window.ETIE_ENGINE_B = {
    places: window.ETIE_ENGINE_B_PLACES,
    findPlaceForPoint: findPlaceForPoint,
    findPlace: findPlace
  };
})();
