import { types } from 'mobx-state-tree';
import BaseDialogStore from './BaseDialogStore';

const SearchDialogStore = types.compose(
  'SearchDialogStore',
  BaseDialogStore,
  types.model({
    type: types.literal('search'),
    /** Words to look for at once */
    query: types.optional(types.string, ''),
  })
);

export default SearchDialogStore;
