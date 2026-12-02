// How a load travels (Air / Sea / Road) and the load types each way allows. Shared by "New load" and "Plan a load".
export type Mode = 'air' | 'sea' | 'road';
export type Kind = 'mawb' | 'container' | 'truck' | 'bag';

export const MODES: { key: Mode; label: string; icon: 'plane' | 'ship' | 'truck' }[] = [
    { key: 'air', label: 'Air', icon: 'plane' },
    { key: 'sea', label: 'Sea', icon: 'ship' },
    { key: 'road', label: 'Road', icon: 'truck' }
];

export const KINDS: Record<Mode, [Kind, string][]> = {
    air: [['mawb', 'MAWB'], ['bag', 'Bag / sack']],
    sea: [['container', 'Container'], ['bag', 'Bag / sack']],
    road: [['truck', 'Truck'], ['bag', 'Bag / sack']]
};

export const KIND_NAME: Record<string, string> = { mawb: 'MAWB', bag: 'Bag', container: 'Container', truck: 'Truck' };
export const MODE_NAME: Record<string, string> = { air: 'Air', sea: 'Sea', road: 'Road' };

/** the mode a load travels by (older loads have none: a container went by sea, the rest by air) */
export const modeOf = (c: { mode?: string | null; kind?: string | null }): Mode =>
    (['air', 'sea', 'road'].includes(String(c.mode)) ? c.mode : c.kind === 'container' ? 'sea' : c.kind === 'truck' ? 'road' : 'air') as Mode;

export const numberLabel = (k: Kind) => ({ bag: 'Bag number', container: 'Container number', truck: 'Truck / trip number', mawb: 'MAWB number' })[k];
export const numberHint = (k: Kind) => ({ bag: 'e.g. BAG-SLL-0012', container: 'e.g. MSKU1234567', truck: 'e.g. TRK-SLL-0003', mawb: 'e.g. 176-12345675' })[k];
export const carrierLabel = (m: Mode) => ({ air: 'Airline / agent', sea: 'Shipping line / agent', road: 'Transporter' })[m];
export const carrierHint = (m: Mode) => ({ air: 'e.g. Emirates SkyCargo', sea: 'e.g. Maersk', road: 'e.g. Al Noor Transport' })[m];
export const tripLabel = (m: Mode) => ({ air: 'Flight no.', sea: 'Vessel', road: 'Truck plate no.' })[m];
export const tripHint = (m: Mode) => ({ air: 'e.g. EK 0861', sea: 'e.g. MSC Aurora', road: 'e.g. 12345 AB' })[m];
