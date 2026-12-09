import test from 'node:test';
import assert from 'node:assert/strict';
import { FoodWheel, FOOD_TURN_MS, foodRewardAt, FOOD_MINI_BALLS, FOOD_HOLE_COUNT } from '../js/food-wheel.js';

test('each food hole pays the slot currently displayed and advances with the wheel', () => {
  const food=new FoodWheel();
  assert.equal(foodRewardAt(food.clock,0).value,4);
  assert.equal(food.settle(0).amount,4);
  food.advance(FOOD_TURN_MS/1000);
  assert.equal(foodRewardAt(food.clock,0).kind,'star');
  assert.equal(food.settle(0).amount,0);
  assert.equal(food.stars,1);
  assert.equal(food.pending,4);
  assert.equal(food.last.hole,0);
});

test('restoring a former eighth-hole result keeps the food machine progress', () => {
  const food=new FoodWheel();
  food.restore({stars:11,faces:3,queue:4,last:{id:9,hole:FOOD_HOLE_COUNT}});
  assert.equal(food.last,null);
  assert.equal(food.stars,11);
  assert.equal(food.faces,3);
  assert.equal(food.pending,4);
});

test('30 stars enqueue exactly 30 spiral coins and progress survives saving', () => {
  const food=new FoodWheel();
  for(let i=0;i<29;i++) assert.equal(food.settle(1).amount,0);
  const loaded=new FoodWheel();
  loaded.restore(JSON.parse(JSON.stringify(food)));
  assert.equal(loaded.stars,29);
  assert.equal(loaded.settle(1).amount,30);
  assert.equal(loaded.stars,0);
  let emitted=0;
  for(let i=0;i<300;i++) loaded.update(.03,()=>emitted++);
  assert.equal(emitted,30);
  assert.equal(loaded.pending,0);
});

test('ten portraits switch the displayed menu and award five free balls once', () => {
  const food=new FoodWheel();
  for(let i=0;i<9;i++) assert.equal(food.settle(3).started,false);
  assert.equal(food.settle(3).started,true);
  assert.equal(food.faces,0);
  assert.equal(food.free,FOOD_MINI_BALLS);
  for(let i=0;i<FOOD_MINI_BALLS;i++) {
    food.launch(true);
    assert.equal(food.settle(2,true).amount,6);
  }
  assert.equal(food.free,0);
  assert.equal(food.inMini,0);
  assert.equal(food.settle(2).amount,3);
});
