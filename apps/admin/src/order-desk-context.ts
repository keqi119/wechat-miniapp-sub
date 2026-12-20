import {createContext} from 'react';
import type {DeskRow} from './order-desk-model';

export const DeskRecord=createContext<DeskRow|null>(null);
