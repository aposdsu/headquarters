"use server";

import {
  changeSeats,
  leaveCar,
  offerToDrive,
  stopDriving,
  takeSeat,
} from "@/server/actions/carpools";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

export async function offer(input: unknown) {
  return offerToDrive(getDb(), await getRequestActor(), input);
}

export async function change(input: unknown) {
  return changeSeats(getDb(), await getRequestActor(), input);
}

export async function take(input: unknown) {
  return takeSeat(getDb(), await getRequestActor(), input);
}

export async function leave(input: unknown) {
  return leaveCar(getDb(), await getRequestActor(), input);
}

export async function stop(input: unknown) {
  return stopDriving(getDb(), await getRequestActor(), input);
}
