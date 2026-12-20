import assert from "node:assert/strict";
import { test } from "node:test";

import { rankItems, scoreRelevance, tokenize } from "../src/core/memory/rank.ts";

test("tokenize splits Chinese words, numbers and latin words", () => {
  const tokens = tokenize("支付超时阈值为 3 秒，retry limit 3");
  assert.ok(tokens.includes("支付"), tokens.join(","));
  assert.ok(tokens.includes("超时"), tokens.join(","));
  assert.ok(tokens.includes("阈值"), tokens.join(","));
  assert.ok(tokens.includes("3"), tokens.join(","));
  assert.ok(tokens.includes("秒"), tokens.join(","));
  assert.ok(tokens.includes("retry"), tokens.join(","));
});

test("a relevant memory scores clearly above an unrelated one", () => {
  const query = "支付超时阈值";
  const relevant = scoreRelevance(query, "单笔支付超时阈值为 3 秒");
  const unrelated = scoreRelevance(query, "订单退款成功后发送通知邮件");

  assert.ok(relevant > 0.5, `relevant=${relevant}`);
  assert.ok(unrelated < 0.1, `unrelated=${unrelated}`);
  assert.ok(relevant > unrelated * 5);
});

test("word overlap beats bigram noise: shared common characters do not match", () => {
  // 旧实现按字符二元组给分；分词后这些句子没有共同词，应接近 0。
  const query = "用户登录";
  const candidate = "支付网关超时阈值为 3 秒";
  assert.ok(scoreRelevance(query, candidate) <= 0.25);
});

test("rankItems orders by score and respects the limit", () => {
  const items = [
    { id: "a", content: "订单退款成功后发送通知邮件" },
    { id: "b", content: "单笔支付超时阈值为 3 秒" },
    { id: "c", content: "用户登录流程，验证码最多错误 5 次" },
  ];
  const ranked = rankItems("支付超时阈值", items, 2);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0]?.item.id, "b");
});
