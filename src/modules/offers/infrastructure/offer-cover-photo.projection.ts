import { offers } from '../db/offers.table';

// Cover = position 0 of the Offer photo list; null when the Offer has no photos. perf-search-geo (0038): the column is
// kept in step with offer_photos by a database trigger, so reading it needs no subquery per row.
export const offerCoverPhotoIdSelection = offers.coverPhotoId;
