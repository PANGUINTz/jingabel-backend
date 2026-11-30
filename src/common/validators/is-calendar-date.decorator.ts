import { ValidateBy, buildMessage } from 'class-validator';
import { isCalendarDate } from '../utils/shop-time.js';

export const IsCalendarDate = () =>
  ValidateBy({
    name: 'isCalendarDate',
    validator: {
      validate: isCalendarDate,
      defaultMessage: buildMessage(
        (prefix) => `${prefix}$property must be a date as YYYY-MM-DD`,
      ),
    },
  });
