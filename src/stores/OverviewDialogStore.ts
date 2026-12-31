import { types } from 'mobx-state-tree';
import BaseDialogStore from './BaseDialogStore';

const OverviewDialogStore = types.compose(
  'OverviewDialogStore',
  BaseDialogStore,
  types.model({
    type: types.literal('overview'),
  })
);

export default OverviewDialogStore;
