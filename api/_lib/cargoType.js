// Air, Sea or Road: the cargo type of a booking; older bookings and orders from Al-Farha Online have it only as "Air Freight"
export const cargoOf = (b, types) => types.find(t => t.code === b?.cargo_type_code)?.name || String(b?.package_type || '').trim().replace(/\s+freight$/i, '') || null;
