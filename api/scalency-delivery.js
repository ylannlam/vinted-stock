import {meter} from '../server/db-meter.js'
import {receiveLotTransfer} from '../server/scalency-delivery.js'
export const config={maxDuration:120}
export default meter(receiveLotTransfer)
