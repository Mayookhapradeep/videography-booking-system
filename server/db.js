const mysql = require("mysql2");

const connection = mysql.createConnection({
host: "localhost",
user: "root",
password: "mayu@123",
database: "videography_booking"
});

connection.connect((err)=>{
if(err){
console.log("Database connection failed");
}
else{
console.log("MySQL Connected");
}
});

module.exports = connection;